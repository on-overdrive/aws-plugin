# AWS

An [overdrive](https://github.com/on-overdrive/overdrive) plugin that shows the
EC2 instances and the RDS databases of a region in the side panel, and starts
or stops them.

- **Profile and region**: choose any profile of your AWS configuration. Each
  profile keeps its own region. The star marks your favorite profile, the one
  selected each time overdrive starts.
- **Resources**: the running ones first, with filters for the stopped ones and
  for all of them.
- **Favorites**: the star of an instance or a database pins it at the top,
  whatever its state.
- **Details, tags and logs**: open a row to read them. Logs are the console
  output of an instance, and the log files of a database.
- **Start and stop**: stopping asks you to confirm. The panel follows the
  change until it ends.

The command palette opens the panel with **Show the AWS resources**.

## Requirements

The [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html),
version 2, with at least one profile (`aws configure sso` or `aws configure`).
The plugin does nothing without it.

When the session of a profile expires, the panel offers to sign in again.

The profile needs these permissions; without one, only the matching part of
the panel fails:

| To                | Actions                                                                                |
| ----------------- | -------------------------------------------------------------------------------------- |
| list              | `ec2:DescribeInstances`, `ec2:DescribeRegions`, `rds:DescribeDBInstances`              |
| read logs         | `ec2:GetConsoleOutput`, `rds:DescribeDBLogFiles`, `rds:DownloadDBLogFilePortion`       |
| start and stop    | `ec2:StartInstances`, `ec2:StopInstances`, `rds:StartDBInstance`, `rds:StopDBInstance` |
| the same, cluster | `rds:StartDBCluster`, `rds:StopDBCluster`                                              |

## Installation

In overdrive, open Settings → Plugins, enter the address of this repository,
press Install, then Approve.

When you first open the panel, overdrive asks whether the plugin may run `aws`.
Choose **Always allow**: each reading runs several commands, and "Allow once"
asks for every one of them. "Always allow" lets the plugin run programs without
asking, so read its code first if you want to be sure of what it does.

The plugin never reads your credentials: the AWS CLI does.

## Good to know

- The databases of an Aurora or Multi-AZ cluster start and stop together, so
  the button acts on the whole cluster.
- AWS starts a stopped database again by itself after 7 days.
- Some resources cannot be stopped, such as one-time Spot Instances. The panel
  shows the reason AWS gives.
- Logs sent to CloudWatch are not shown.
- To run the AWS CLI as little as possible, the panel shows again for a
  minute what it last read, and reads the profiles and the regions once each
  time overdrive starts. **Refresh** reads the resources and the profiles
  again.

## Development

```sh
node --test
```

The icons come from [Phosphor](https://phosphoricons.com), under the MIT
license.
