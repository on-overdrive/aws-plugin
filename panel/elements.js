// Small builders shared by the scripts of the panel.

/** Creates an element; text given as content is never read as HTML. */
function element(tag, className, ...content) {
  const created = document.createElement(tag);
  if (className) {
    created.className = className;
  }
  created.append(...content.filter((part) => part !== null));
  return created;
}

function button(className, onClick, ...content) {
  const created = element("button", className, ...content);
  created.type = "button";
  created.addEventListener("click", onClick);
  return created;
}

/** Shows an icon in a button, with the label read aloud and shown on hover. */
function setIconButton(target, iconName, label) {
  target.replaceChildren(icon(iconName));
  target.title = label;
  target.setAttribute("aria-label", label);
}

function spinner() {
  const created = element("span", "spinner");
  created.setAttribute("aria-hidden", "true");
  return created;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago a date was, such as `5 h`. */
function elapsedSince(date) {
  const elapsed = Date.now() - new Date(date).getTime();
  if (elapsed >= DAY) {
    return `${Math.floor(elapsed / DAY)} d`;
  }
  if (elapsed >= HOUR) {
    return `${Math.floor(elapsed / HOUR)} h`;
  }
  return `${Math.max(Math.floor(elapsed / MINUTE), 0)} min`;
}

function formatDate(date) {
  return new Date(date).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
