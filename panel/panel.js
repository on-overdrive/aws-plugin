// The panel: the instances and databases of the profile and region chosen,
// the favorites first.

/**
 * How long the resources read are shown again without reading them anew,
 * when none of them is changing state.
 */
const FRESH_FOR = 60 * 1000;

/**
 * `changeCheckDelay`: how long after a reading a service with a resource
 * changing state is read again. A database takes minutes to start or stop.
 */
const SERVICES = {
  ec2: {
    title: "EC2 instances",
    none: "No EC2 instances",
    list: Aws.listInstances,
    changeCheckDelay: 8 * 1000,
  },
  rds: {
    title: "RDS databases",
    none: "No RDS databases",
    list: Aws.listDatabases,
    changeCheckDelay: 30 * 1000,
  },
};

const FILTERS = {
  running: {
    label: "Running",
    accepts: (resource) => !Aws.isStopped(resource),
  },
  stopped: { label: "Stopped", accepts: Aws.isStopped },
  all: { label: "All", accepts: () => true },
};

/** What to do about the failures that stop everything, by kind. */
const BLOCKING_FAILURES = {
  missing: {
    icon: "terminal",
    title: "Install the AWS CLI",
    text: "This panel reads your account with the AWS CLI, which is not on this computer. Install it, then check again.",
    commands: ["brew install awscli", "winget install Amazon.AWSCLI"],
    retry: "Check again",
  },
  denied: {
    icon: "lock",
    title: "Allow the AWS CLI",
    text: "Choose “Always allow” when overdrive asks, or allow the plugin to run programs in Settings → Plugins. “Allow once” asks again for every command.",
    retry: "Ask again",
  },
  signIn: {
    icon: "signIn",
    title: "Sign in to AWS",
    text: "The session of this profile has expired. Signing in opens your browser.",
    retry: "Try again",
  },
  credentials: {
    icon: "key",
    title: "No credentials for this profile",
    text: "Set up a profile in a terminal, then try again.",
    commands: ["aws configure sso", "aws configure"],
    retry: "Try again",
  },
};

const run = overdrive.process.run;
const header = document.querySelector("header");
const profilePicker = document.getElementById("profile-picker");
const profileSelect = document.getElementById("profile");
const favoriteProfileButton = document.getElementById("favorite-profile");
const regionSelect = document.getElementById("region");
const refreshButton = document.getElementById("refresh");
const filters = document.getElementById("filters");
const content = document.getElementById("content");

let selection = { profile: "", region: "" };
let profiles = [];
let regions = Object.keys(Aws.REGION_PLACES);
/** The failure shown in place of the resources, if any. */
let blocking = null;
let services = emptyServices();
/** The rows on screen, by service and identifier, kept when they change. */
let rows = new Map();
/** The profiles whose regions are being read. */
const readingRegions = new Set();

function emptyServices() {
  // `reading` counts the readings, so that a slow one never replaces a later
  // one; `readAt` dates the resources, and `changeCheck` is the timer that
  // reads them again.
  return Object.fromEntries(
    Object.keys(SERVICES).map((service) => [
      service,
      {
        resources: null,
        error: "",
        loading: false,
        reading: 0,
        readAt: 0,
        changeCheck: 0,
      },
    ]),
  );
}

function allResources() {
  return Object.values(services).flatMap((service) => service.resources ?? []);
}

/* Reading */

async function loadService(service) {
  const state = services[service];
  const reading = ++state.reading;
  const isCurrent = () =>
    services[service] === state && state.reading === reading;
  state.loading = true;
  try {
    const resources = await SERVICES[service].list(run, selection);
    if (isCurrent()) {
      state.resources = resources;
      state.error = "";
      keepResources(service);
    }
  } catch (error) {
    if (isCurrent()) {
      state.error = error.message;
      if (BLOCKING_FAILURES[error.kind]) {
        blocking = error;
        stopChangeChecks();
      }
    }
  } finally {
    if (isCurrent()) {
      state.loading = false;
      render();
      scheduleChangeCheck(service);
    }
  }
}

/** Dates the resources of a service, and keeps them for the next showing. */
function keepResources(service) {
  const state = services[service];
  state.readAt = Date.now();
  cache.keepReading(selection, service, state.resources, state.readAt);
}

/**
 * Shows the resources of a service read before, and tells whether they are
 * recent enough not to read them now.
 */
function restoreResources(service) {
  const kept = cache.reading(selection, service);
  if (!kept) {
    return false;
  }
  const state = services[service];
  state.resources = kept.resources;
  state.readAt = kept.readAt;
  if (kept.resources.some(Aws.isChanging)) {
    // Read again when the delay since that reading runs out.
    scheduleChangeCheck(service);
    return true;
  }
  const age = Date.now() - kept.readAt;
  return age >= 0 && age < FRESH_FOR;
}

/** Reads the resources, unless `reuse` and those read before are recent. */
async function loadResources(reuse = false) {
  blocking = null;
  const loading = Object.keys(SERVICES)
    .filter((service) => !(reuse && restoreResources(service)))
    .map(loadService);
  render();
  await Promise.all(loading);
}

/** Reads a service again while one of its resources changes state. */
function scheduleChangeCheck(service) {
  const state = services[service];
  clearTimeout(state.changeCheck);
  if (blocking || !state.resources?.some(Aws.isChanging)) {
    return;
  }
  const delay = state.readAt + SERVICES[service].changeCheckDelay - Date.now();
  state.changeCheck = setTimeout(
    () => {
      if (services[service] === state && !state.loading) {
        loadService(service);
      }
    },
    Math.max(0, delay),
  );
}

function stopChangeChecks() {
  Object.values(services).forEach((state) => clearTimeout(state.changeCheck));
}

async function loadProfiles() {
  profiles = await Aws.listProfiles(run);
  cache.setProfiles(profiles);
  renderPickers();
}

/** Reads the regions enabled for the profile, once until overdrive quits. */
async function loadRegions() {
  const { profile } = selection;
  const known = cache.session.regions[profile];
  if (known) {
    regions = known;
    renderPickers();
    return;
  }
  if (readingRegions.has(profile)) {
    return;
  }
  readingRegions.add(profile);
  try {
    const enabled = await Aws.listRegions(run, selection);
    if (enabled.length > 0) {
      cache.setRegions(profile, enabled);
      if (profile === selection.profile) {
        regions = enabled;
        renderPickers();
      }
    }
  } catch (error) {
    // The known regions stay listed; reading the resources shows what is wrong.
    console.error("AWS:", error.message);
  } finally {
    readingRegions.delete(profile);
  }
}

/* Choosing */

async function select(profile, region) {
  stopChangeChecks();
  selection = { profile, region };
  services = emptyServices();
  rows = new Map();
  preferences.setSelection(selection);
  renderPickers();
  await Promise.all([loadResources(true), loadRegions()]);
}

async function selectProfile(profile) {
  // The region shown belongs to the previous profile until its own is known.
  const region =
    preferences.regions[profile] ?? (await Aws.configuredRegion(run, profile));
  await select(profile, region);
}

async function start() {
  blocking = null;
  renderSkeleton();
  try {
    await Promise.all([preferences.load(), cache.load()]);
    profiles = cache.session.profiles ?? [];
    const known = preferences.profile;
    if (known && preferences.regions[known]) {
      // Shown at once; the profiles follow, unless read already.
      const loading = select(known, preferences.regions[known]);
      if (!cache.session.profiles) {
        await loadProfiles();
      }
      if (profiles.length === 0 || profiles.includes(known)) {
        await loading;
        return;
      }
    } else if (!cache.session.profiles) {
      // One command first: the user may have to allow it, or to install the CLI.
      await loadProfiles();
    }
    await selectProfile(
      profiles.includes("default") ? "default" : (profiles[0] ?? ""),
    );
  } catch (error) {
    blocking = error;
    render();
  }
}

async function signIn() {
  const asked = selection;
  const { signInArguments } = blocking;
  content.replaceChildren(
    message("signIn", "Waiting for your browser", [
      element("p", "", "Finish signing in there; the resources show next."),
      spinner(),
    ]),
  );
  try {
    await Aws.signIn(run, asked.profile, signInArguments);
  } catch (error) {
    if (asked === selection) {
      blocking = error;
      render();
    }
    return;
  }
  if (asked === selection) {
    await Promise.all([loadResources(), loadRegions()]);
  }
}

/* Changing */

async function changePower(resource, action) {
  const asked = selection;
  await Aws.changePower(run, asked, resource, action);
  if (asked !== selection) {
    return;
  }
  // Shown at once; a reading under way would bring the old state back.
  const state = services[resource.service];
  state.reading++;
  state.loading = false;
  const changed = (candidate) =>
    candidate.identifier === resource.identifier ||
    (resource.cluster && candidate.cluster === resource.cluster);
  state.resources = state.resources.map((candidate) =>
    changed(candidate)
      ? { ...candidate, state: action === "start" ? "starting" : "stopping" }
      : candidate,
  );
  keepResources(resource.service);
  render();
  scheduleChangeCheck(resource.service);
}

function toggleFavorite(resource) {
  preferences.toggleFavorite(selection, resource);
  render();
}

/* Showing */

function renderPickers() {
  const { favoriteProfile } = preferences;
  const listed = [
    ...new Set([selection.profile, ...profiles].filter(Boolean)),
  ].sort(
    (first, second) =>
      Number(second === favoriteProfile) - Number(first === favoriteProfile) ||
      first.localeCompare(second),
  );
  header.hidden = selection.region === "";
  profilePicker.hidden = listed.length === 0;
  profileSelect.replaceChildren(
    ...listed.map(
      (profile) =>
        new Option(
          profile === favoriteProfile && profile !== selection.profile
            ? `★ ${profile}`
            : profile,
          profile,
        ),
    ),
  );
  profileSelect.value = selection.profile;
  const favorite =
    selection.profile !== "" && selection.profile === favoriteProfile;
  favoriteProfileButton.classList.toggle("active", favorite);
  favoriteProfileButton.setAttribute("aria-pressed", String(favorite));
  setIconButton(
    favoriteProfileButton,
    favorite ? "starFilled" : "star",
    favorite
      ? "Favorite profile, chosen when overdrive starts"
      : "Make this the favorite profile, chosen when overdrive starts",
  );

  regionSelect.replaceChildren(
    ...[...new Set([...regions, selection.region].filter(Boolean))]
      .sort()
      .map((region) => {
        const place = Aws.REGION_PLACES[region];
        return new Option(place ? `${place} · ${region}` : region, region);
      }),
  );
  regionSelect.value = selection.region;
}

function renderFilters() {
  const resources = allResources();
  filters.replaceChildren(
    ...Object.entries(FILTERS).map(([identifier, filter]) => {
      const created = button(
        "filter",
        () => {
          preferences.setFilter(identifier);
          render();
          filters.querySelector("[aria-pressed=true]").focus();
        },
        filter.label,
        element(
          "span",
          "count",
          String(resources.filter(filter.accepts).length),
        ),
      );
      created.setAttribute(
        "aria-pressed",
        String(preferences.filter === identifier),
      );
      return created;
    }),
  );
}

function message(iconName, title, parts) {
  return element(
    "section",
    "message",
    icon(iconName, 28),
    element("h2", "", title),
    ...parts,
  );
}

function blockingView() {
  const description = BLOCKING_FAILURES[blocking.kind];
  if (!description) {
    return message("warning", "AWS could not be read", [
      element("p", "", blocking.message),
      button("button primary", start, "Try again"),
    ]);
  }
  const canSignIn = blocking.kind === "signIn";
  return message(description.icon, description.title, [
    element("p", "", description.text),
    ...(description.commands ?? []).map((command) =>
      element("code", "", command),
    ),
    element(
      "div",
      "answers",
      button(canSignIn ? "button" : "button primary", start, description.retry),
      canSignIn ? button("button primary", signIn, "Sign in") : null,
    ),
  ]);
}

function skeletonRows() {
  return [0, 1].map(() =>
    element(
      "div",
      "skeleton",
      element("span", "tile"),
      element("span", "text", element("span", "bar"), element("span", "bar")),
    ),
  );
}

function renderSkeleton() {
  content.replaceChildren(
    ...Object.values(SERVICES).map(({ title }) =>
      element(
        "section",
        "group",
        element("h2", "", title),
        element("div", "list", ...skeletonRows()),
      ),
    ),
  );
}

function rowOf(resource) {
  const key = `${resource.service}:${resource.identifier}`;
  if (!rows.has(key)) {
    rows.set(
      key,
      createResourceRow(selection, { changePower, toggleFavorite }),
    );
  }
  const row = rows.get(key);
  const clusterSize = resource.cluster
    ? services.rds.resources.filter(
        ({ cluster }) => cluster === resource.cluster,
      ).length
    : 1;
  row.update(resource, clusterSize);
  return row.view;
}

function favoritesView() {
  const favorites = allResources().filter((resource) =>
    preferences.isFavorite(selection, resource),
  );
  return favorites.length > 0
    ? element(
        "section",
        "group",
        element("h2", "", "Favorites"),
        element("div", "list", ...favorites.map(rowOf)),
      )
    : null;
}

function serviceView(service) {
  const { title, none } = SERVICES[service];
  const { resources, error, loading } = services[service];
  const heading = element("h2", "", title);
  const view = element("section", "group", heading);
  if (error) {
    view.append(element("p", "problem", error));
  }
  if (!resources) {
    if (loading) {
      view.append(element("div", "list", ...skeletonRows()));
    }
    return view;
  }
  if (resources.length === 0) {
    view.append(element("p", "quiet", `${none} in ${selection.region}.`));
    return view;
  }
  heading.append(
    element(
      "span",
      "count",
      `${resources.filter(FILTERS.running.accepts).length} of ${resources.length} running`,
    ),
  );
  const others = resources.filter(
    (resource) => !preferences.isFavorite(selection, resource),
  );
  const shown = others.filter(FILTERS[preferences.filter].accepts);
  if (shown.length > 0) {
    view.append(element("div", "list", ...shown.map(rowOf)));
  } else if (others.length > 0) {
    view.append(
      element(
        "p",
        "quiet",
        `${others.length === resources.length ? "None" : "No others"} ${preferences.filter}.`,
      ),
    );
  } else if (!error) {
    // Every one of them is in the favorites.
    return null;
  }
  return view;
}

/** Puts the sections on screen again, keeping the scroll and the focus. */
function render() {
  const loading = Object.values(services).some((service) => service.loading);
  refreshButton.disabled = loading;
  refreshButton.classList.toggle("loading", loading);
  filters.hidden = blocking !== null;
  if (blocking) {
    content.replaceChildren(blockingView());
    return;
  }
  renderFilters();
  const { scrollTop } = content;
  const focused = document.activeElement;
  const logs = [...content.querySelectorAll(".log-output")].map((output) => [
    output,
    output.scrollTop,
  ]);
  content.replaceChildren(
    ...[favoritesView(), ...Object.keys(SERVICES).map(serviceView)].filter(
      Boolean,
    ),
  );
  content.scrollTop = scrollTop;
  logs.forEach(([output, top]) => {
    output.scrollTop = top;
  });
  if (content.contains(focused)) {
    focused.focus({ preventScroll: true });
  }
}

setIconButton(refreshButton, "refresh", "Refresh");
refreshButton.addEventListener("click", () => {
  if (blocking) {
    start();
    return;
  }
  // The profiles are otherwise read once until overdrive quits.
  loadProfiles().catch((error) => console.error("AWS:", error.message));
  loadResources();
});
profileSelect.addEventListener("change", () => {
  selectProfile(profileSelect.value).catch((error) => {
    blocking = error;
    render();
  });
});
regionSelect.addEventListener("change", () =>
  select(selection.profile, regionSelect.value),
);
favoriteProfileButton.addEventListener("click", () => {
  preferences.toggleFavoriteProfile(selection.profile);
  renderPickers();
});

overdrive.ready().then(start);
