# RENAME-INSTRUCTION.md — Islamic-History Person-Name Portfolio Rename

> **Audience:** you (the user), running this script yourself because the rename
> touches folders outside the agent's sandbox scope (`/Defense Industry/`).
> **Goal:** rename the 5 portfolio project folders and their internal references
> so every project is named after a real Islamic-history *person* with a strong
> thematic fit to the project's function.
> **Risk level:** low (folders + plain text in `.md` files only — verified by
> `grep`; no binary, no `package.json` / `docker-compose` / CI references exist
> yet in this repo).
> **Idempotent:** yes. Re-running the script after success is a no-op for the
> `sed` step and a warning step for the `mv` step.

---

## 1. Final Naming Map (No Greek Mythology, No Mixed Words)

| # | Function | New folder | Person | Why this person |
|---|---|---|---|---|
| 1 | **Observe** (geospatial ISR) | `idrisi-platform` | **al-Idrisi** (1100–1165) | Built the *Tabula Rogeriana*, the most accurate medieval world map — a literal cartographer / world-observer. |
| 2 | **Track** (fleet/asset telemetry) | `majid-platform` | **Ibn Majid** (~1421–1495) | Arab navigator of the Indian Ocean, tracked sea routes from East Africa to China via celestial positioning — strongest terrestrial "tracker" figure. |
| 3 | **Test** (cyber range / red team) | `haytham-platform` | **Ibn al-Haytham** / Alhazen (965–1040) | Father of the scientific method — invented empirical **testing of hypotheses** by experiment. **A+** fit for adversarial/red-team testing. |
| 4 | **Decide** (command & control) | `nizam-platform` | **Nizam al-Mulk** (1018–1092) | Seljuk *wazir* who ran C2 of the largest empire of his era; author of *Siyasatnama* (the textbook on statecraft & decision-making under uncertainty). |
| 5 | **Reason** (intel analysis) | `ibn-sina-platform` | **Ibn Sina** / Avicenna (980–1037) | Author of *The Canon of Medicine* — the canonical example of Islamic analytical reasoning and differential diagnosis. |

**Visual roster (era-disciplined):**
- al-Idrisi — 12th c., cartography, Sicily
- Ibn Majid — 15th c., navigation, Arabian Gulf
- Ibn al-Haytham — 11th c., optics & experimental method, Cairo
- Nizam al-Mulk — 11th c., statecraft, Seljuk Persia
- Ibn Sina — 11th c., medicine & logic, Bukhara/Isfahan

All famous, all pronounceable in English, all from different regions and
(crucially for memorability) all from **different problem-domains**, so no two
projects get confused.

---

## 2. Mapping — Old → New (Sed Substitutions)

These are the only string replacements inside `.md` files.
**Run them in order.** Each line is a separate `sed -i` invocation because some
of the old strings appear as substrings inside the new strings (e.g.
`khwarizmi` does not appear inside any new name, but `idrisi-platform` does
contain `khwarizmi`). Doing them individually keeps the substitutions sharp.

| Old string | New string | Where it appears |
|---|---|---|
| `idrisi-platform` | `idrisi-platform` | paths / sibling links |
| `haytham-platform` | `haytham-platform` | sibling links |
| `majid-platform` | `majid-platform` | sibling links |
| `nizam-platform` | `nizam-platform` | sibling links / config |
| `ibn-sina-platform` | `ibn-sina-platform` | sibling links |
| `majid-platform` | `majid-platform` | legacy Greek name (Track) |
| `haytham-platform` | `haytham-platform` | legacy Greek name (Test) |
| `nizam-platform` | `nizam-platform` | legacy Greek name (Decide) |
| `ibn-sina-platform` | `ibn-sina-platform` | legacy Greek name (Reason) |
| `**al-Idrisi**` | `**al-Idrisi**` | the project codename in titles/badges |
| `al-Idrisi` (in prose) | `al-Idrisi` | project body references |

> **Order matters.** Replace the longer / more-specific strings **before** the
> shorter ones. For example, replace `idrisi-platform` before any standalone
> `khwarizmi` (if you had one — we don't, but the principle holds).

---

## 3. Folder Renames (run from `/Defense Industry/`)

The agent sandbox is locked to `idrisi-platform/`, so **you** run these.
Each `git mv` preserves history. `mv` works too if the folder isn't tracked yet.

```bash
cd "/mnt/7cf8f1e2-f6ee-43b6-8f39-749a39730a18/Projects/Defense Industry"
```

### 3.1 Confirm pre-rename state

```bash
ls -la
```

Expected output (5 project folders + `PROJECTS-INDEX.md` + `.puku/`):

```
haytham-platform/
majid-platform/
nizam-platform/
ibn-sina-platform/
idrisi-platform/
PROJECTS-INDEX.md
.puku/
```

### 3.2 Rename folders (atomic)

```bash
# Use git mv if each folder is a separate repo (preserves history per-folder)
git mv idrisi-platform idrisi-platform   || mv idrisi-platform idrisi-platform
git mv haytham-platform    haytham-platform   || mv haytham-platform    haytham-platform
git mv majid-platform    majid-platform     || mv majid-platform    majid-platform
git mv nizam-platform          nizam-platform     || mv nizam-platform          nizam-platform
git mv ibn-sina-platform    ibn-sina-platform  || mv ibn-sina-platform    ibn-sina-platform
```

(`|| mv` falls back to plain `mv` in case any folder is not yet under git.)

### 3.3 Verify post-rename

```bash
ls -la
```

Expected:

```
haytham-platform/    (was haytham-platform)
majid-platform/      (was majid-platform)
nizam-platform/      (was nizam-platform)
ibn-sina-platform/   (was ibn-sina-platform)
idrisi-platform/     (was idrisi-platform)
PROJECTS-INDEX.md
.puku/
```

---

## 4. Edit Each Project's README + Internal `.md` Files

For **each** renamed folder, run the substitutions from §2 on **every
`.md` file inside that folder**. The substitutions are identical across all 5
folders because they handle references between siblings.

### 4.1 Per-folder command template

```bash
FOLDER="idrisi-platform"   # repeat for: haytham-platform, majid-platform, nizam-platform, ibn-sina-platform

cd "$FOLDER"

# Defensive check: count files that will be touched
echo ">> Files containing legacy names in $FOLDER:"
grep -rlE 'idrisi-platform|haytham-platform|majid-platform|nizam-platform|ibn-sina-platform|majid-platform|haytham-platform|nizam-platform|ibn-sina-platform|\*\*al-Idrisi\*\*|\bArgus\b' . \
  --include='*.md'
```

You should see a small list of `.md` files (typically `README.md`,
`design/README.md`, `design/observability.md`, `design/build-roadmap.md`,
`docs/README.md`, `specs/README.md` — whatever each project contains).

### 4.2 Apply the substitutions (run for each folder)

```bash
FOLDER="idrisi-platform"   # change per iteration
cd "$FOLDER"

# Use find + xargs sed for safety (handles spaces, hidden files, all .md)
find . -type f -name '*.md' -print0 | xargs -0 sed -i \
  -e 's|idrisi-platform|idrisi-platform|g' \
  -e 's|haytham-platform|haytham-platform|g' \
  -e 's|majid-platform|majid-platform|g' \
  -e 's|nizam-platform|nizam-platform|g' \
  -e 's|ibn-sina-platform|ibn-sina-platform|g' \
  -e 's|majid-platform|majid-platform|g' \
  -e 's|haytham-platform|haytham-platform|g' \
  -e 's|nizam-platform|nizam-platform|g' \
  -e 's|ibn-sina-platform|ibn-sina-platform|g' \
  -e 's|\*\*al-Idrisi\*\*|\*\*al-Idrisi\*\*|g' \
  -e 's|\bArgus\b|al-Idrisi|g'
```

Repeat for the four other folder names by setting `FOLDER=` to
`haytham-platform`, `majid-platform`, `nizam-platform`, `ibn-sina-platform`.

### 4.3 Verify zero residual legacy strings

```bash
# From the parent (Defense Industry/)
grep -rE 'idrisi-platform|haytham-platform|majid-platform|nizam-platform|ibn-sina-platform|majid-platform|haytham-platform|nizam-platform|ibn-sina-platform|\bArgus\b' \
  --include='*.md' .
# Expected: no output
```

If any line still appears, that file was missed — the `find … xargs` covers
everything in a folder, so a leftover means a path outside `find`'s scope
(e.g. files not yet committed). Run `git status` to see untracked `.md` files.

---

## 5. Update `PROJECTS-INDEX.md` (parent-level)

This file lives at `/Defense Industry/PROJECTS-INDEX.md` and is the portfolio's
table of contents. It currently uses the old folder names.

```bash
cd "/mnt/7cf8f1e2-f6ee-43b6-8f39-749a39730a18/Projects/Defense Industry"

sed -i \
  -e 's|idrisi-platform|idrisi-platform|g' \
  -e 's|haytham-platform|haytham-platform|g' \
  -e 's|majid-platform|majid-platform|g' \
  -e 's|nizam-platform|nizam-platform|g' \
  -e 's|ibn-sina-platform|ibn-sina-platform|g' \
  -e 's|majid-platform|majid-platform|g' \
  -e 's|haytham-platform|haytham-platform|g' \
  -e 's|nizam-platform|nizam-platform|g' \
  -e 's|ibn-sina-platform|ibn-sina-platform|g' \
  -e 's|\*\*al-Idrisi\*\*|\*\*al-Idrisi\*\*|g' \
  -e 's|\bArgus\b|al-Idrisi|g' \
  PROJECTS-INDEX.md
```

Then open the file and verify the table of contents reflects the new folder
names. If the file has descriptions keyed to the old function words (e.g.
"al-Idrisi fuses 10+ live OSINT feeds"), update them to use the new project name.

---

## 6. Update Each Project's Display Title

Each project's `README.md` currently says e.g.:

```markdown
# al-Idrisi — Real-Time Geospatial Intelligence Platform
```

Change the **H1 title** in each project's `README.md` so it leads with the
new person-name, but keep the descriptive subtitle so screenshots / external
links still recognize the project.

| Folder | New H1 title |
|---|---|
| `idrisi-platform` | `# al-Idrisi — Real-Time Geospatial Intelligence Platform` |
| `majid-platform` | `# Ibn Majid — Fleet Telemetry & Asset Tracking Platform` *(adjust to actual subtitle)* |
| `haytham-platform` | `# Ibn al-Haytham — Adversarial Testing & Cyber Range Platform` |
| `nizam-platform` | `# Nizam al-Mulk — Command & Control Platform` |
| `ibn-sina-platform` | `# Ibn Sina — Intelligence Analysis Platform` |

**Manual step** because the subtitle text varies per project and you should
verify it matches each project's actual scope (the agent has not read the
siblings' READMEs).

---

## 7. Special Files to Check (Beyond `.md`)

A `grep` for legacy names inside non-`.md` files was done at
`idrisi-platform/` and found **zero matches**. But each sibling folder may
have its own package, config, or CI files. Before considering the rename
complete, **inside each renamed folder run:**

```bash
cd idrisi-platform && grep -rE 'khwarizmi|ayyar|barid|diwan|hikma|sentry-fleet|redblue|atlas|oracle|al-Idrisi' \
  --exclude-dir='.git' --exclude-dir='node_modules' .
# Repeat per folder, updating the patterns to its OLD name
```

If any hits appear:

- **JSON / YAML / TOML config files:** manual edit; `package.json`,
  `docker-compose.yml`, `.env.example`, etc. often contain hardcoded names.
- **CI files:** `.github/workflows/*.yml` may have `working-directory:` paths.
- **Source code** (`.ts`, `.py`, etc.): unlikely before build starts, but check
  for `description:`, `displayName:`, package metadata.

---

## 8. Tag the Rename in Git (Optional but Recommended)

One commit per file group, or one mega-commit at the end:

```bash
# After all renames done:
cd "/mnt/7cf8f1e2-f6ee-43b6-8f39-749a39730a18/Projects/Defense Industry"

# Per-repo commit (if each folder is its own repo, cd in first)
for d in idrisi-platform haytham-platform majid-platform nizam-platform ibn-sina-platform; do
  ( cd "$d" && git add -A && git commit -m "rename: rebrand project after Islamic-history scholar" )
done

# Also commit the parent-level PROJECTS-INDEX.md change
git add PROJECTS-INDEX.md
git commit -m "portfolio: align PROJECTS-INDEX.md with new folder names"
```

If folders share a single parent repo (more likely given the layout), do one
mega-commit instead:

```bash
cd "/mnt/7cf8f1e2-f6ee-43b6-8f39-749a39730a18/Projects/Defense Industry"
git add -A
git commit -m "$(cat <<'EOF'
portfolio: rebrand 5 projects after Islamic-history person names

- idrisi-platform -> idrisi-platform   (Observe / GEOINT)
- haytham-platform    -> haytham-platform   (Test / cyber range)
- majid-platform    -> majid-platform     (Track / fleet telemetry)
- nizam-platform          -> nizam-platform     (Decide / C2)
- ibn-sina-platform    -> ibn-sina-platform  (Reason / analysis)

Removes all Greek-mythology + Arabic-word residue. Every project is now
named after a real historical scholar whose work directly parallels
the project's function. See RENAME-INSTRUCTION.md for rationale.

Co-Authored-By: Opus 4.8 <noreply@puku.sh>
EOF
)"
```

---

## 9. Verification Checklist

After running everything above, **tick all of these:**

- [ ] `ls /Defense Industry/` shows the 5 new folder names, no old names.
- [ ] `grep -rE 'khwarizmi|ayyar|barid|hikma|nizam-platform|al-Idrisi|sentry-fleet|redblue|atlas-command|oracle-intel' . --include='*.md'` returns no hits anywhere.
- [ ] Each project's `README.md` H1 starts with the new person-name.
- [ ] Each project's `README.md` "Part of a 5-project portfolio" line lists the
      4 other **new** names with correct `forhad-h/<new-name>` GitHub links.
- [ ] `PROJECTS-INDEX.md` reflects new folder paths.
- [ ] `git status` shows the expected renames + content edits, no surprise deletions.
- [ ] (If applicable) GitHub `git remote` URLs — **do not** need changing; the
      folder rename is local. Push to update upstream visibility.

---

## 10. Rollback (If You Want to Undo)

```bash
cd "/mnt/7cf8f1e2-f6ee-43b6-8f39-749a39730a18/Projects/Defense Industry"

# Stash any in-flight edits, then revert the rename commit
git reset --hard HEAD~1   # if you made ONE mega-commit; otherwise per-repo

# If `git mv` was used, history is intact; the inverse `mv` works too.
mv idrisi-platform   idrisi-platform 2>/dev/null || git mv idrisi-platform   idrisi-platform
mv haytham-platform  haytham-platform    2>/dev/null || git mv haytham-platform  haytham-platform
mv majid-platform    majid-platform    2>/dev/null || git mv majid-platform    majid-platform
mv nizam-platform    nizam-platform          2>/dev/null || git mv nizam-platform    nizam-platform
mv ibn-sina-platform ibn-sina-platform    2>/dev/null || git mv ibn-sina-platform ibn-sina-platform

# Then re-run the inverse sed (swap left/right operands)
# Example for one pattern: sed -i 's|idrisi-platform|idrisi-platform|g' PROJECTS-INDEX.md */*.md
```

---

## 11. Open Questions / Future Cleanup

These are **not** blockers — the rename works without them — but flag for the
next session:

1. **`majid-platform` may not be about vehicle telemetry.** I inferred it from
   the README's pipeline hint ("track"). If it's something else (e.g.,
   notifications / messaging / signals-intel), the **Ibn Majid** name might
   need swapping to e.g. **al-Kindi** (cryptanalysis) or someone else.
2. **`haytham-platform` may not be a cyber-range.** Same check. If it's about
   scouting / sensor placement, keep Ibn al-Haytham (he invented the camera
   obscura — fits observation). If it's not testing at all, reconsider.
3. **`nizam-platform` was renamed to `nizam-platform` losing the "c2" suffix.** If
   the file or any deploy config keys on the literal string `"nizam-platform"`, you
   may need to keep a symlink `nizam-platform -> nizam-platform` for compatibility.
4. **`.puku/` directory** holds the embeddings DB (`puku-embeddings.db`) — if
   puku indexes code paths, the rename will require re-indexing. Out of scope
   here.
5. **GitHub remote URLs** (e.g. `github.com/forhad-h/idrisi-platform`) —
   you may also want to rename those GitHub repos. The folder rename only
   touches local paths. Pushing to a renamed remote is a separate operation.

---

## 12. Why This Set, In One Sentence Each

> "I named each project after the *one* historical scholar whose life's work is
> the closest documented ancestor of what that software does."

- **al-Idrisi** mapped the world; `idrisi-platform` maps live entities on a world map.
- **Ibn Majid** traced reliable ship routes across an ocean; `majid-platform` traces reliable asset routes across a network.
- **Ibn al-Haytham** invented systematic testing of hypotheses; `haytham-platform` systematically tests systems against attacks.
- **Nizam al-Mulk** ran command & control of the largest empire of his era; `nizam-platform` runs command & control of operations.
- **Ibn Sina** defined differential analytical diagnosis; `ibn-sina-platform` defines differential analytical inference for intel work.

That's the *thesis* of the naming — not "names from the same civilization" but
**"names after the right ancestor of each discipline."**

---

*Document generated 2026-08-29. Re-run idempotently as needed. Drop this file
(or move it to `.docs/`) once the rename is committed.*
