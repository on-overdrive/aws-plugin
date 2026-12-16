// What the panel remembers: the profile and the regions chosen, the favorite
// profile and the favorite resources.

// The first two are also written in main.js, which applies the favorite profile.
const PROFILE_KEY = "profile";
const FAVORITE_PROFILE_KEY = "favoriteProfile";
const REGIONS_KEY = "regions";
const FAVORITES_KEY = "favorites";
const FILTER_KEY = "filter";

const preferences = {
  profile: "",
  favoriteProfile: "",
  /** The last region chosen for each profile. */
  regions: {},
  favorites: new Set(),
  filter: "running",

  async load() {
    const [profile, favoriteProfile, regions, favorites, filter] =
      await Promise.all(
        [
          PROFILE_KEY,
          FAVORITE_PROFILE_KEY,
          REGIONS_KEY,
          FAVORITES_KEY,
          FILTER_KEY,
        ].map((key) => overdrive.storage.get(key)),
      );
    this.profile = profile ?? favoriteProfile ?? "";
    this.favoriteProfile = favoriteProfile ?? "";
    this.regions = regions ?? {};
    this.favorites = new Set(favorites ?? []);
    this.filter = filter ?? "running";
  },

  setSelection({ profile, region }) {
    this.profile = profile;
    this.regions[profile] = region;
    save(PROFILE_KEY, profile);
    save(REGIONS_KEY, this.regions);
  },

  toggleFavoriteProfile(profile) {
    this.favoriteProfile = this.favoriteProfile === profile ? "" : profile;
    save(FAVORITE_PROFILE_KEY, this.favoriteProfile);
  },

  isFavorite(selection, resource) {
    return this.favorites.has(favoriteKey(selection, resource));
  },

  toggleFavorite(selection, resource) {
    const key = favoriteKey(selection, resource);
    if (!this.favorites.delete(key)) {
      this.favorites.add(key);
    }
    save(FAVORITES_KEY, [...this.favorites]);
  },

  setFilter(filter) {
    this.filter = filter;
    save(FILTER_KEY, filter);
  },
};

/** Two accounts or regions can hold databases of the same name. */
function favoriteKey({ profile, region }, { service, identifier }) {
  return [profile, region, service, identifier].join("|");
}

function save(key, value) {
  overdrive.storage
    .set(key, value)
    .catch((error) => console.error("AWS:", error.message));
}
