# Changelog

The changes worth knowing, the latest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions
[Semantic Versioning](https://semver.org/).

## 1.1.0 - 2026-12-18

### Changed

- The panel runs the AWS CLI far less often. Shown again within a minute, it
  shows the resources it last read without running any command; after a
  minute, it shows them at once while it reads them again.
- The profiles and the regions are read once each time overdrive starts.
  Changing region no longer reads the regions again.
- **Refresh** also reads the profiles again, to show one just added.
- A database starting or stopping is checked every 30 seconds rather than 8,
  as it takes minutes. Instances are still checked every 8 seconds.
- The console of an instance outside the Nitro system is read with one
  command rather than two, after the first time.
- The panel no longer runs `aws --version` before listing the profiles.

## 1.0.0 - 2026-12-16

### Added

- The EC2 instances and the RDS databases of a region, the running ones
  first, with filters for the stopped ones and for all of them.
- Any profile of the AWS configuration, each with its own region, and a
  favorite profile selected each time overdrive starts.
- Favorite resources, pinned at the top.
- The details, tags and logs of each resource.
- Starting and stopping resources, a whole cluster for the databases of an
  Aurora or Multi-AZ cluster, followed until the change ends.
- Signing in again when the session of a profile expires.
