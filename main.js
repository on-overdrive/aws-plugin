// The background script: opens the panel from the command palette, and goes
// back to the favorite profile each time overdrive starts.

// The keys are also written in panel/preferences.js, which this page does not load.
const PROFILE_KEY = "profile";
const FAVORITE_PROFILE_KEY = "favoriteProfile";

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

overdrive.ready().then(selectFavoriteProfile).catch(reportError);
