// What the panel keeps between two showings, as it loads again each time its
// tab is shown, so as to run the AWS CLI as little as possible: the resources
// last read and, until overdrive quits, the profiles and the regions of each.

// Also written in main.js, which forgets the session when overdrive starts.
const SESSION_KEY = "session";
const RESOURCES_KEY = "resources";
/** Larger readings are not kept: the plugin may store 1 MiB in all. */
const MAXIMUM_KEPT_SIZE = 256 * 1024;

const cache = {
  /** The profiles, null until read, and the regions enabled, by profile. */
  session: { profiles: null, regions: {} },
  /** The last selection read: `{ key, services: { [service]: { resources, readAt } } }`. */
  resources: null,

  async load() {
    const [session, resources] = await Promise.all(
      [SESSION_KEY, RESOURCES_KEY].map((key) => overdrive.storage.get(key)),
    );
    this.session = {
      profiles: session?.profiles ?? null,
      regions: session?.regions ?? {},
    };
    this.resources = resources ?? null;
  },

  setProfiles(profiles) {
    this.session.profiles = profiles;
    save(SESSION_KEY, this.session);
  },

  setRegions(profile, regions) {
    this.session.regions[profile] = regions;
    save(SESSION_KEY, this.session);
  },

  /** What was last read of a service for this selection, if anything. */
  reading(selection, service) {
    return this.resources?.key === selectionKey(selection)
      ? (this.resources.services[service] ?? null)
      : null;
  },

  keepReading(selection, service, resources, readAt) {
    const key = selectionKey(selection);
    if (this.resources?.key !== key) {
      this.resources = { key, services: {} };
    }
    this.resources.services[service] = { resources, readAt };
    if (JSON.stringify(this.resources).length <= MAXIMUM_KEPT_SIZE) {
      save(RESOURCES_KEY, this.resources);
    } else {
      overdrive.storage
        .delete(RESOURCES_KEY)
        .catch((error) => console.error("AWS:", error.message));
    }
  },
};

function selectionKey({ profile, region }) {
  return `${profile}|${region}`;
}
