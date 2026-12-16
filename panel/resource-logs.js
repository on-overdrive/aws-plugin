// The logs of a resource: the console of an instance, or the log files of a
// database.

const FAILURE_LINE = /\b(error|fatal|panic|critical)\b/i;
const WARNING_LINE = /\bwarn(ing)?\b/i;
const EMPTY_LOGS = {
  ec2: "Nothing on the console yet. AWS can take a few minutes to show the output of an instance.",
  rds: "This database has no logs yet.",
};

function logLine(text) {
  const tone = FAILURE_LINE.test(text)
    ? "failure"
    : WARNING_LINE.test(text)
      ? "warning"
      : "";
  return element("div", `log-line ${tone}`, text || " ");
}

/** Builds the logs view of a resource, which reads them at once. */
function createLogsView(selection, resource) {
  const run = overdrive.process.run;
  const files = element("select", "log-files");
  files.setAttribute("aria-label", "Log file");
  const source = element("span", "log-source", "Console output");
  const refresh = button("icon-button", () => load());
  setIconButton(refresh, "refresh", "Read the logs again");
  const output = element("div", "log-output");
  output.tabIndex = 0;
  const view = element(
    "div",
    "logs",
    element(
      "div",
      "log-toolbar",
      resource.service === "rds" ? files : source,
      refresh,
    ),
    output,
  );
  files.hidden = true;
  /** Counts the readings, so that a slow one never replaces a later one. */
  let reading = 0;

  function showMessage(className, ...content) {
    output.replaceChildren(element("p", className, ...content));
  }

  function showLines(lines) {
    if (lines.length === 0) {
      showMessage("quiet", EMPTY_LOGS[resource.service]);
      return;
    }
    output.replaceChildren(...lines.map(logLine));
    output.scrollTop = output.scrollHeight;
  }

  /** Lists the files again, keeping the one on screen. */
  async function listFiles() {
    const found = await Aws.listLogFiles(run, selection, resource.identifier);
    const previous = files.value;
    files.replaceChildren(
      ...found.map((file) => new Option(file.name, file.name)),
    );
    files.hidden = found.length === 0;
    if (found.some((file) => file.name === previous)) {
      files.value = previous;
    }
  }

  async function read(listAgain) {
    if (resource.service === "ec2") {
      return Aws.readConsole(run, selection, resource.identifier);
    }
    if (listAgain) {
      await listFiles();
    }
    return files.value
      ? Aws.readLogFile(run, selection, resource.identifier, files.value)
      : [];
  }

  async function load(listAgain = true) {
    const current = ++reading;
    refresh.disabled = true;
    showMessage("quiet", spinner(), "Reading the logs…");
    try {
      const lines = await read(listAgain);
      if (current === reading) {
        showLines(lines);
      }
    } catch (error) {
      if (current === reading) {
        showMessage("problem", error.message);
      }
    } finally {
      if (current === reading) {
        refresh.disabled = false;
      }
    }
  }

  files.addEventListener("change", () => load(false));
  load();
  return view;
}
