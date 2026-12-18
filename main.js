// The background script: opens the panel from the command palette and, each
// time overdrive starts, goes back to the favorite profile and forgets the
// profiles and regions the panel read.

// The keys are also written in panel/preferences.js and panel/cache.js, which
// this page does not load.
const PROFILE_KEY = "profile";
const FAVORITE_PROFILE_KEY = "favoriteProfile";
const SESSION_KEY = "session";

function reportError(error) {
  console.error("AWS:", error.message);
}

/**
 * The panel loads again each time its tab is shown, so it cannot tell a start
 * of overdrive by itself and keeps the last profile chosen.
 */
async function selectFavoriteProfile() {
  const favorite = await overdrive.storage.get(FAVORITE_PROFILE_KEY);
  if (favorite) {
    await overdrive.storage.set(PROFILE_KEY, favorite);
  }
}

overdrive.commands.register("show", () =>
  overdrive.panels.open("resources").catch(reportError),
);

overdrive
  .ready()
  .then(() =>
    Promise.all([
      selectFavoriteProfile(),
      overdrive.storage.delete(SESSION_KEY),
    ]),
  )
  .catch(reportError);
