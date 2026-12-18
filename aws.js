// Reads and changes EC2 instances and RDS databases with the AWS CLI. Holds no
// interface: shared by the panel and the tests.
(function () {
  "use strict";

  const READ_TIMEOUT_SECONDS = 60;
  /** Signing in waits for the user in the browser. */
  const SIGN_IN_TIMEOUT_SECONDS = 300;
  const DEFAULT_REGION = "us-east-1";
  const MAXIMUM_LOG_LINES = 1000;

  const REGION_PLACES = {
    "af-south-1": "Cape Town",
    "ap-east-1": "Hong Kong",
    "ap-east-2": "Taipei",
    "ap-northeast-1": "Tokyo",
    "ap-northeast-2": "Seoul",
    "ap-northeast-3": "Osaka",
    "ap-south-1": "Mumbai",
    "ap-south-2": "Hyderabad",
    "ap-southeast-1": "Singapore",
    "ap-southeast-2": "Sydney",
    "ap-southeast-3": "Jakarta",
    "ap-southeast-4": "Melbourne",
    "ap-southeast-5": "Malaysia",
    "ap-southeast-6": "New Zealand",
    "ap-southeast-7": "Thailand",
    "ca-central-1": "Central Canada",
    "ca-west-1": "Calgary",
    "eu-central-1": "Frankfurt",
    "eu-central-2": "Zurich",
    "eu-north-1": "Stockholm",
    "eu-south-1": "Milan",
    "eu-south-2": "Spain",
    "eu-west-1": "Ireland",
    "eu-west-2": "London",
    "eu-west-3": "Paris",
    "il-central-1": "Tel Aviv",
    "me-central-1": "UAE",
    "me-south-1": "Bahrain",
    "mx-central-1": "Mexico",
    "sa-east-1": "São Paulo",
    "us-east-1": "N. Virginia",
    "us-east-2": "Ohio",
    "us-west-1": "N. California",
    "us-west-2": "Oregon",
  };

  const ENGINE_NAMES = {
    "aurora-mysql": "Aurora MySQL",
    "aurora-postgresql": "Aurora PostgreSQL",
    docdb: "DocumentDB",
    mariadb: "MariaDB",
    mysql: "MySQL",
    neptune: "Neptune",
    postgres: "PostgreSQL",
  };

  /** States that soon give way to another one, worth reading again. */
  const CHANGING_STATES = new Set([
    "pending",
    "starting",
    "stopping",
    "rebooting",
    "creating",
  ]);

  const INSTANCES_QUERY =
    "Reservations[].Instances[].{identifier:InstanceId,state:State.Name,type:InstanceType,zone:Placement.AvailabilityZone,privateAddress:PrivateIpAddress,publicAddress:PublicIpAddress,launchedAt:LaunchTime,platform:PlatformDetails,network:VpcId,image:ImageId,tags:Tags}";
  const DATABASES_QUERY =
    "DBInstances[].{identifier:DBInstanceIdentifier,state:DBInstanceStatus,type:DBInstanceClass,zone:AvailabilityZone,engine:Engine,engineVersion:EngineVersion,address:Endpoint.Address,port:Endpoint.Port,cluster:DBClusterIdentifier,storage:AllocatedStorage,multipleZones:MultiAZ,createdAt:InstanceCreateTime,tags:TagList}";
  const LOG_FILES_QUERY =
    "DescribeDBLogFiles[].{name:LogFileName,size:Size,writtenAt:LastWritten}";

  /**
   * A failure of the AWS CLI. Its kind tells what the user can do about it:
   * `missing`, `denied`, `signIn` (with the arguments of the command that
   * signs in), `credentials` or `failed`.
   */
  class AwsFailure extends Error {
    constructor(kind, message, signInArguments = null) {
      super(message);
      this.kind = kind;
      this.signInArguments = signInArguments;
    }
  }

  function readFailure(standardError) {
    const text = standardError.trim();
    const explained =
      /An error occurred \(([^)]+)\) when calling the (\w+) operation[^:]*: ([\s\S]+)/.exec(
        text,
      );
    // An expired SSO session fails while asking for the credentials of the role.
    if (explained && explained[2] !== "GetRoleCredentials") {
      return new AwsFailure(
        "failed",
        `${explained[3].trim()} (${explained[1]})`,
      );
    }
    if (/aws login/i.test(text)) {
      return new AwsFailure("signIn", "Your AWS session has expired.", [
        "login",
      ]);
    }
    if (explained || /\bsso\b/i.test(text)) {
      return new AwsFailure("signIn", "Your AWS session has expired.", [
        "sso",
        "login",
      ]);
    }
    if (
      /unable to locate credentials|config profile .* could not be found|partial credentials/i.test(
        text,
      )
    ) {
      return new AwsFailure("credentials", text);
    }
    return new AwsFailure(
      "failed",
      text || "The AWS CLI failed without saying why.",
    );
  }

  /** Runs the AWS CLI and returns what it printed. */
  async function execute(
    run,
    commandArguments,
    timeoutSeconds = READ_TIMEOUT_SECONDS,
  ) {
    let result;
    try {
      result = await run("aws", commandArguments, { timeoutSeconds });
    } catch (error) {
      if (error.kind === "executableMissing") {
        throw new AwsFailure("missing", "The AWS CLI is not installed.");
      }
      if (error.kind === "denied") {
        throw new AwsFailure("denied", error.message);
      }
      throw new AwsFailure("failed", error.message);
    }
    if (result.timedOut) {
      throw new AwsFailure("failed", "AWS took too long to answer.");
    }
    if (result.exitCode !== 0) {
      throw readFailure(result.standardError);
    }
    if (result.truncated) {
      throw new AwsFailure("failed", "AWS answered more than can be read.");
    }
    return result.standardOutput;
  }

  function profileArguments(profile) {
    return profile ? ["--profile", profile] : [];
  }

  /** Runs a command on the region and profile selected, and reads its JSON. */
  async function request(run, selection, commandArguments) {
    const output = await execute(run, [
      ...commandArguments,
      "--region",
      selection.region,
      ...profileArguments(selection.profile),
      "--output",
      "json",
    ]);
    return output.trim() ? JSON.parse(output) : null;
  }

  /**
   * The configured profiles; none when the AWS CLI is too old to list them.
   * Fails with the kind `missing` or `denied` when it cannot run at all.
   */
  async function listProfiles(run) {
    try {
      const output = await execute(run, ["configure", "list-profiles"]);
      return output
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .sort((first, second) => first.localeCompare(second));
    } catch (error) {
      if (error.kind === "failed") {
        return [];
      }
      throw error;
    }
  }

  /** The region configured for a profile; the command fails when there is none. */
  async function configuredRegion(run, profile) {
    try {
      const output = await execute(run, [
        "configure",
        "get",
        "region",
        ...profileArguments(profile),
      ]);
      return output.trim() || DEFAULT_REGION;
    } catch (error) {
      if (error.kind === "missing" || error.kind === "denied") {
        throw error;
      }
      return DEFAULT_REGION;
    }
  }

  /** The regions enabled for the account. */
  async function listRegions(run, selection) {
    const regions = await request(run, selection, [
      "ec2",
      "describe-regions",
      "--query",
      "Regions[].RegionName",
    ]);
    return (regions ?? []).sort();
  }

  function readTags(tags) {
    return (tags ?? [])
      .map((tag) => ({ key: tag.Key, value: tag.Value ?? "" }))
      .sort((first, second) => first.key.localeCompare(second.key));
  }

  function toInstance(raw) {
    const tags = readTags(raw.tags);
    const name = tags.find((tag) => tag.key === "Name")?.value;
    return { ...raw, service: "ec2", name: name || raw.identifier, tags };
  }

  function toDatabase(raw) {
    return {
      ...raw,
      service: "rds",
      name: raw.identifier,
      engineName: ENGINE_NAMES[raw.engine] ?? raw.engine,
      tags: readTags(raw.tags),
    };
  }

  /** The started resources first, then by name. */
  function compareResources(first, second) {
    return (
      Number(isStopped(first)) - Number(isStopped(second)) ||
      first.name.localeCompare(second.name) ||
      first.identifier.localeCompare(second.identifier)
    );
  }

  async function listInstances(run, selection) {
    const instances = await request(run, selection, [
      "ec2",
      "describe-instances",
      "--filters",
      "Name=instance-state-name,Values=pending,running,stopping,stopped",
      "--query",
      INSTANCES_QUERY,
    ]);
    return (instances ?? []).map(toInstance).sort(compareResources);
  }

  async function listDatabases(run, selection) {
    const databases = await request(run, selection, [
      "rds",
      "describe-db-instances",
      "--query",
      DATABASES_QUERY,
    ]);
    return (databases ?? []).map(toDatabase).sort(compareResources);
  }

  function isStopped(resource) {
    return resource.state === "stopped";
  }

  function isChanging(resource) {
    return CHANGING_STATES.has(resource.state);
  }

  function canStop(resource) {
    return resource.state === "running" || resource.state === "available";
  }

  /**
   * Starts or stops a resource. The databases of a cluster only start and stop
   * together, through their cluster.
   */
  async function changePower(run, selection, resource, action) {
    let target;
    if (resource.service === "ec2") {
      target = [
        "ec2",
        `${action}-instances`,
        "--instance-ids",
        resource.identifier,
      ];
    } else if (resource.cluster) {
      target = [
        "rds",
        `${action}-db-cluster`,
        "--db-cluster-identifier",
        resource.cluster,
      ];
    } else {
      target = [
        "rds",
        `${action}-db-instance`,
        "--db-instance-identifier",
        resource.identifier,
      ];
    }
    await request(run, selection, target);
  }

  /** The last lines of a log, without the codes that color a terminal. */
  function readLogLines(text) {
    const lines = (text ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
      .replace(/\r/g, "")
      .trimEnd()
      .split("\n");
    return lines.length === 1 && lines[0] === ""
      ? []
      : lines.slice(-MAXIMUM_LOG_LINES);
  }

  /** The instances that cannot give their latest output, not asked for it again. */
  const withoutLatestOutput = new Set();

  /** What an instance wrote on its console. */
  async function readConsole(run, selection, identifier) {
    const command = ["ec2", "get-console-output", "--instance-id", identifier];
    if (!withoutLatestOutput.has(identifier)) {
      try {
        const answer = await request(run, selection, [...command, "--latest"]);
        return readLogLines(answer?.Output);
      } catch (error) {
        // Only instances of the Nitro system give their latest output.
        if (!/UnsupportedOperation|InvalidParameter/.test(error.message)) {
          throw error;
        }
        withoutLatestOutput.add(identifier);
      }
    }
    const answer = await request(run, selection, command);
    return readLogLines(answer?.Output);
  }

  /** The log files of a database that hold something, the latest first. */
  async function listLogFiles(run, selection, identifier) {
    const files = await request(run, selection, [
      "rds",
      "describe-db-log-files",
      "--db-instance-identifier",
      identifier,
      "--query",
      LOG_FILES_QUERY,
    ]);
    return (files ?? [])
      .filter((file) => file.size > 0)
      .sort((first, second) => second.writtenAt - first.writtenAt);
  }

  /** The end of a log file; following the pages would start at its beginning. */
  async function readLogFile(run, selection, identifier, name) {
    const answer = await request(run, selection, [
      "rds",
      "download-db-log-file-portion",
      "--db-instance-identifier",
      identifier,
      "--log-file-name",
      name,
      "--no-paginate",
    ]);
    return readLogLines(answer?.LogFileData);
  }

  /** Opens the browser to sign in, and returns once the user did. */
  async function signIn(run, profile, signInArguments) {
    await execute(
      run,
      [...signInArguments, ...profileArguments(profile)],
      SIGN_IN_TIMEOUT_SECONDS,
    );
  }

  const Aws = {
    REGION_PLACES,
    AwsFailure,
    canStop,
    changePower,
    compareResources,
    configuredRegion,
    isChanging,
    isStopped,
    listDatabases,
    listInstances,
    listLogFiles,
    listProfiles,
    listRegions,
    readConsole,
    readLogFile,
    signIn,
  };

  if (typeof module === "object") {
    module.exports = Aws;
  } else {
    window.Aws = Aws;
  }
})();
