"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const aws = require("../aws.js");

const SELECTION = { profile: "work", region: "eu-west-3" };

/** Answers each command with the first answer whose key starts it, and records them. */
function fakeRun(answers) {
  const commands = [];
  const run = async (command, commandArguments) => {
    assert.equal(command, "aws");
    const line = commandArguments.join(" ");
    commands.push(line);
    const key = Object.keys(answers).find((start) => line.startsWith(start));
    const answer = answers[key];
    if (answer instanceof Error) throw answer;
    const failed = typeof answer?.failure === "string";
    return {
      exitCode: failed ? 255 : 0,
      standardOutput: failed
        ? ""
        : typeof answer === "string"
          ? answer
          : JSON.stringify(answer ?? null),
      standardError: failed ? answer.failure : "",
      truncated: false,
      timedOut: false,
    };
  };
  return { run, commands };
}

function failureOfKind(kind) {
  return Object.assign(new Error(kind), { kind });
}

test("tells that the AWS CLI is missing or refused", async () => {
  for (const [given, expected] of [
    ["executableMissing", "missing"],
    ["denied", "denied"],
  ]) {
    const { run } = fakeRun({ configure: failureOfKind(given) });
    await assert.rejects(aws.listProfiles(run), { kind: expected });
  }
});

test("names instances by their tag and puts the started ones first", async () => {
  const { run, commands } = fakeRun({
    "ec2 describe-instances": [
      { identifier: "i-1", state: "stopped", tags: null },
      {
        identifier: "i-2",
        state: "running",
        tags: [
          { Key: "Name", Value: "web" },
          { Key: "Environment", Value: "staging" },
        ],
      },
    ],
  });
  const instances = await aws.listInstances(run, SELECTION);
  assert.deepEqual(
    instances.map((instance) => instance.name),
    ["web", "i-1"],
  );
  assert.deepEqual(
    instances[0].tags.map((tag) => tag.key),
    ["Environment", "Name"],
  );
  assert.match(commands[0], /--region eu-west-3 --profile work --output json$/);
});

test("reads nothing as an empty list", async () => {
  const { run } = fakeRun({ rds: "" });
  assert.deepEqual(await aws.listDatabases(run, SELECTION), []);
});

test("starts and stops the right thing", async () => {
  const cases = [
    [
      { service: "ec2", identifier: "i-1" },
      "start",
      "ec2 start-instances --instance-ids i-1 ",
    ],
    [
      { service: "rds", identifier: "orders" },
      "stop",
      "rds stop-db-instance --db-instance-identifier orders ",
    ],
    [
      { service: "rds", identifier: "shop-1", cluster: "shop" },
      "stop",
      "rds stop-db-cluster --db-cluster-identifier shop ",
    ],
  ];
  for (const [resource, action, expected] of cases) {
    const { run, commands } = fakeRun({});
    await aws.changePower(run, SELECTION, resource, action);
    assert.equal(commands.length, 1);
    assert.ok(commands[0].startsWith(expected), commands[0]);
  }
});

test("tells failures apart", async () => {
  const cases = [
    [
      "An error occurred (UnauthorizedException) when calling the GetRoleCredentials operation: Session token not found or invalid",
      "signIn",
      /expired/,
    ],
    [
      "An error occurred (AccessDenied) when calling the DescribeDBInstances operation: Not allowed on arn:aws:sso:::x",
      "failed",
      /^Not allowed/,
    ],
    [
      "Error loading SSO Token: Token for work does not exist",
      "signIn",
      /expired/,
    ],
    [
      "Your session has expired. Please reauthenticate using 'aws login'.",
      "signIn",
      /expired/,
    ],
    [
      'Unable to locate credentials. You can configure credentials by running "aws configure".',
      "credentials",
      /Unable to locate/,
    ],
    [
      "The config profile (work) could not be found",
      "credentials",
      /could not be found/,
    ],
    [
      "\nAn error occurred (UnauthorizedOperation) when calling the DescribeInstances operation: You are not authorized.",
      "failed",
      /^You are not authorized\. \(UnauthorizedOperation\)$/,
    ],
  ];
  for (const [failure, kind, message] of cases) {
    const { run } = fakeRun({ ec2: { failure } });
    await assert.rejects(aws.listInstances(run, SELECTION), { kind, message });
  }
});

test("signs in with the command the failure asks for", async () => {
  const { run, commands } = fakeRun({});
  await aws.signIn(run, "work", ["sso", "login"]);
  assert.deepEqual(commands, ["sso login --profile work"]);
});

test("falls back when a profile has no region and the CLI lists no profile", async () => {
  const { run } = fakeRun({
    "configure get": { failure: "" },
    "configure list-profiles": { failure: "Invalid choice" },
  });
  assert.equal(await aws.configuredRegion(run, "work"), "us-east-1");
  assert.deepEqual(await aws.listProfiles(run), []);
});

test("reads the console of instances that cannot give the latest output", async () => {
  let calls = 0;
  const run = async (command, commandArguments) => {
    calls++;
    return commandArguments.includes("--latest")
      ? {
          exitCode: 254,
          standardOutput: "",
          standardError:
            "An error occurred (UnsupportedOperation) when calling the GetConsoleOutput operation: No.",
        }
      : {
          exitCode: 0,
          standardOutput: JSON.stringify({
            Output: "\u001b[32mok\u001b[0m booted\r\nready\r\n",
          }),
          standardError: "",
        };
  };
  assert.deepEqual(await aws.readConsole(run, SELECTION, "i-1"), [
    "ok booted",
    "ready",
  ]);
  assert.equal(calls, 2);
  // Not asked for the latest output again.
  await aws.readConsole(run, SELECTION, "i-1");
  assert.equal(calls, 3);
});

test("lists the log files that hold something, the latest first", async () => {
  const { run } = fakeRun({
    "rds describe-db-log-files": [
      { name: "old", size: 10, writtenAt: 1 },
      { name: "empty", size: 0, writtenAt: 3 },
      { name: "new", size: 10, writtenAt: 2 },
    ],
  });
  const files = await aws.listLogFiles(run, SELECTION, "orders");
  assert.deepEqual(
    files.map((file) => file.name),
    ["new", "old"],
  );
});
