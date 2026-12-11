# PAPI_OS

## Learning roadmap

[Interactive learning roadmap](https://puppypepper.github.io/papi_os/) —
from the current kernel to a self-written network stack, Rust applications,
HTTP communication, and a trace-driven educational OS. The roadmap is in
Japanese and includes small exercises, verification criteria, primary
references, and browser-local progress/notes with JSON export and import.
Choose system, light, or dark appearance in the header; the preference is
saved separately from learning progress. V01 is an optional support exercise,
so NIC discovery and packet I/O can come first.

The first Rust application runs as a `no_std` kernel task. Separately built
ELF applications and protected user-mode execution are later milestones;
ordinary Rust `std` binaries are not supported by the current kernel.

The [PR roadmap](https://puppypepper.github.io/papi_os/pr-roadmap.html) splits
the same journey into feature-sized pull requests (PR-01 NIC registers through
PR-13 HTTP GET). PR-01 to PR-05, the NIC driver phase, each have an interactive
explainer page (`docs/pr-0*.html`) with step-through diagrams and calculators
for page walks, BARs, PTE flags, descriptor rings and interrupts. The top page
also carries a bilingual (Japanese/English) glossary; edit its terms in
`docs/glossary-data.js`. On every docs page those terms are highlighted, and
clicking one (or the 用語集 tab on the right edge, or pressing `/`) opens the
glossary in a side drawer next to the text (`docs/glossary-drawer.js`).

The site is static HTML/CSS/JavaScript in `docs/`. To preview locally:

```sh
python3 -m http.server 8000 --directory docs
```

Edit `docs/roadmap-data.js` to update the curriculum. Source-code observations
are separate from personal learning checkmarks; recheck the kernel and update
the source revision when changing those observations. GitHub Pages publishes
the site when documentation changes are pushed to `main`.

The Pages build uses `.github/scripts/build-pages.py` to publish assets with
content hashes in their filenames, so updated HTML loads the matching JS/CSS
instead of an older cached copy. Source files keep their simple local URLs.

## pre-requisites

- qemu

## how to run

```sh
$ cargo install bootimage
```

```sh
$ cargo run
```

## RustRover / IntelliJ note

This project uses a custom JSON target: `x86_64-papi_os.json`.

JetBrains IDEs sometimes run `cargo metadata` outside the project root, so the local `.cargo/config.toml` is not picked up. When that happens, the IDE can show an error like this:

```text
error: `.json` target specs require -Zjson-target-spec
```

If you see that error in RustRover or IntelliJ, add this file:

`~/.cargo/config.toml`

```toml
[unstable]
json-target-spec = true
```

Then reload the Cargo project in the IDE.
