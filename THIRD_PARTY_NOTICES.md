# Third-party notices

Internal provenance record (Selective Code Integration Policy, FI-0032; `.claude/rules/assembly-first.md`). This file lists source code copied or adapted into this repository from other projects, with the copyright notice and license text each license requires. It ships with any distributed build that contains such code. It is not product content.

Packages installed as dependencies keep their own license files in the installed package; they are recorded in `docs/INTEGRATIONS.md`.

## Copied or adapted code

Add an entry per upstream source:

- Files: repository paths that contain the copied portion.
- Source: `<owner/repo>` at `<commit or version>`.
- License: SPDX identifier, followed by the full license text including the copyright line.
- Changes: one line on what was adapted.

### pg-boss: retry backoff with jitter, attempt fence and lost-heartbeat patterns

- Files: `core/durable-tasks/src/backoff.ts` (backoff formula); the SQL in `core/durable-tasks/src/tasks.ts` follows the same attempt-fence and heartbeat-expiry patterns.
- Source: `timgit/pg-boss` at `fa80ef8449da9af623719f3ef08d4559fe9eee59` (`src/plans.ts`).
- Changes: formula re-expressed for our columns and in TypeScript; fence extended with a fencing token and workspace scope.
- License: MIT

```text
The MIT License (MIT)

Copyright (c) 2016 Tim Jones

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Prometheus Alertmanager: example routing configuration

- Files: `infra/compose/alertmanager/alertmanager.yml`.
- Source: `prometheus/alertmanager` at `4409c7b80d0bb0c68b3c635ec9999db188eadcb0` (`examples/ha/alertmanager.yml`, `docs/configuration.md`).
- Changes: receiver, routes, inhibition labels and webhook authorization changed for SaaS Prototype.
- License: Apache-2.0 (full text: <https://www.apache.org/licenses/LICENSE-2.0>; copy in `docs/coordination/source-research/F05/LICENSES/Apache-2.0-alertmanager.txt`). NOTICE:

```text
Prometheus Alertmanager
Copyright 2013-2015 The Prometheus Authors

This product includes software developed at
SoundCloud Ltd. (http://soundcloud.com/).


The following components are included in this product:

Bootstrap
http://getbootstrap.com
Copyright 2011-2014 Twitter, Inc.
Licensed under the MIT License
```
