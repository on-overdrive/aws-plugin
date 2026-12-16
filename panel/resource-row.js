// One instance or database: its state, the button that starts or stops it, and
// its details, tags and logs once opened.

const STATE_LABELS = { available: "Running", pending: "Starting" };
const PROBLEM_STATE = /fail|incompatible|inaccessible|restore-error|full/;

function stateLabel(state) {
  const words = STATE_LABELS[state] ?? state.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function stateTone(resource) {
  if (Aws.isStopped(resource)) {
    return "stopped";
  }
  if (PROBLEM_STATE.test(resource.state)) {
    return "failed";
  }
  return Aws.canStop(resource) ? "running" : "changing";
}

function summary(resource) {
  if (resource.service === "rds") {
    return [`${resource.engineName} ${resource.engineVersion}`, resource.type];
  }
  return Aws.canStop(resource)
    ? [resource.type, `up ${elapsedSince(resource.launchedAt)}`]
    : [resource.type, resource.zone];
}

function details(resource) {
  const entries =
    resource.service === "ec2"
      ? [
          ["Instance", resource.identifier],
          ["Type", resource.type],
          ["Zone", resource.zone],
          ["Public IP", resource.publicAddress],
          ["Private IP", resource.privateAddress],
          ["Platform", resource.platform],
          ["VPC", resource.network],
          ["Image", resource.image],
          [
            "Last start",
            resource.launchedAt && formatDate(resource.launchedAt),
          ],
        ]
      : [
          ["Endpoint", resource.address],
          ["Port", resource.port],
          ["Engine", `${resource.engineName} ${resource.engineVersion}`],
          ["Class", resource.type],
          ["Cluster", resource.cluster],
          [
            "Zone",
            resource.multipleZones
              ? `${resource.zone}, with a standby in another`
              : resource.zone,
          ],
          // Aurora storage grows by itself: AWS reports 1 GiB whatever it holds.
          ["Storage", resource.cluster ? null : `${resource.storage} GiB`],
          ["Created", resource.createdAt && formatDate(resource.createdAt)],
        ];
  return entries.filter(([, value]) => value);
}

function definitionList(entries) {
  return element(
    "dl",
    "",
    ...entries.flatMap(([name, value]) => [
      element("dt", "", name),
      element("dd", "", String(value)),
    ]),
  );
}

function stopConsequence(resource, clusterSize) {
  if (resource.service === "ec2") {
    return "It goes offline until you start it again, and its public IP may change.";
  }
  const target =
    resource.cluster && clusterSize > 1
      ? `The ${clusterSize} databases of this cluster go offline until you start it again.`
      : "It goes offline until you start it again.";
  return `${target} AWS starts it again by itself after 7 days.`;
}

/**
 * Builds a row. `changePower(resource, action)` starts or stops the resource
 * and `toggleFavorite(resource)` pins it; both show the result through
 * `update`.
 */
function createResourceRow(selection, { changePower, toggleFavorite }) {
  let resource;
  let clusterSize = 1;
  let shownTab = "details";
  let logsView = null;
  let confirming = false;
  let requesting = false;
  let problem = "";

  const tile = element("span", "tile");
  const name = element("span", "name");
  const meta = element("span", "meta");
  const head = button(
    "head",
    () => setOpen(body.hidden),
    tile,
    element("span", "text", name, meta),
    element("span", "chevron", icon("chevron", 12)),
  );
  const star = button("icon-button star", () => toggleFavorite(resource));
  const power = button("icon-button power", pressPower);
  const notice = element("div", "notice");
  const tabs = element("div", "tabs");
  tabs.setAttribute("role", "tablist");
  const content = element("div", "tab-content");
  content.setAttribute("role", "tabpanel");
  const body = element("div", "body", tabs, content);
  const view = element(
    "article",
    "resource",
    element("div", "line", head, star, power),
    notice,
    body,
  );
  setOpen(false);

  function setOpen(open) {
    body.hidden = !open;
    view.classList.toggle("open", open);
    head.setAttribute("aria-expanded", String(open));
    if (open) {
      showTabs();
    }
  }

  function pressPower() {
    problem = "";
    if (Aws.canStop(resource)) {
      confirming = !confirming;
      showNotice();
    } else {
      request("start");
    }
  }

  async function request(action) {
    confirming = false;
    requesting = true;
    problem = "";
    show();
    showNotice();
    try {
      await changePower(resource, action);
    } catch (error) {
      problem = error.message;
    } finally {
      requesting = false;
      show();
      showNotice();
    }
  }

  function showPower() {
    const stopped = Aws.isStopped(resource);
    const changing = requesting || Aws.isChanging(resource);
    const target = resource.cluster
      ? `cluster ${resource.cluster}`
      : resource.name;
    power.disabled = changing || (!stopped && !Aws.canStop(resource));
    power.classList.toggle("stop", !stopped);
    setIconButton(
      power,
      stopped ? "play" : "stop",
      `${stopped ? "Start" : "Stop"} ${target}`,
    );
    if (changing) {
      power.replaceChildren(spinner());
    }
  }

  function showNotice() {
    notice.hidden = !confirming && !problem;
    notice.className = `notice ${confirming ? "" : "problem"}`;
    if (!confirming) {
      notice.replaceChildren(problem);
      return;
    }
    const cancel = button(
      "button",
      () => {
        confirming = false;
        showNotice();
        power.focus();
      },
      "Cancel",
    );
    notice.replaceChildren(
      element(
        "p",
        "",
        element("strong", "", `Stop ${resource.cluster ?? resource.name}?`),
        ` ${stopConsequence(resource, clusterSize)}`,
      ),
      element(
        "div",
        "answers",
        cancel,
        button(
          "button danger",
          () => request("stop"),
          resource.cluster ? "Stop cluster" : "Stop",
        ),
      ),
    );
    cancel.focus();
  }

  function showTabs() {
    const definitions = [
      ["details", "Details"],
      ["tags", `Tags ${resource.tags.length}`],
      ["logs", "Logs"],
    ];
    tabs.replaceChildren(
      ...definitions.map(([identifier, label]) => {
        const tab = button(
          "tab",
          () => {
            shownTab = identifier;
            showTabs();
            tabs.querySelector("[aria-selected=true]").focus();
          },
          label,
        );
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", String(shownTab === identifier));
        return tab;
      }),
    );
    if (shownTab === "logs") {
      logsView ??= createLogsView(selection, resource);
      if (content.firstChild !== logsView) {
        content.replaceChildren(logsView);
      }
    } else if (shownTab === "tags" && resource.tags.length === 0) {
      content.replaceChildren(element("p", "quiet", "No tags."));
    } else {
      content.replaceChildren(
        definitionList(
          shownTab === "tags"
            ? resource.tags.map((tag) => [tag.key, tag.value || "(empty)"])
            : details(resource),
        ),
      );
    }
  }

  function show() {
    const tone = stateTone(resource);
    tile.className = `tile ${tone}`;
    tile.replaceChildren(
      icon(resource.service === "ec2" ? "computer" : "database"),
    );
    name.textContent = resource.name;
    name.title = resource.name;
    meta.replaceChildren(
      element("span", `state ${tone}`, stateLabel(resource.state)),
      ...summary(resource).map((part) => element("span", "", part)),
    );
    const favorite = preferences.isFavorite(selection, resource);
    star.classList.toggle("active", favorite);
    star.setAttribute("aria-pressed", String(favorite));
    setIconButton(
      star,
      favorite ? "starFilled" : "star",
      favorite ? "Remove from the favorites" : "Add to the favorites",
    );
    showPower();
  }

  function update(nextResource, nextClusterSize) {
    const changed =
      JSON.stringify(nextResource) !== JSON.stringify(resource) ||
      nextClusterSize !== clusterSize;
    resource = nextResource;
    clusterSize = nextClusterSize;
    show();
    if (!changed) {
      return;
    }
    confirming = confirming && Aws.canStop(resource);
    showNotice();
    if (!body.hidden) {
      showTabs();
    }
  }

  return { view, update };
}
