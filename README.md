# VMD Lab

Practice with the VMD 1.9 windows for MIP 662. Each exercise opens a practice copy of VMD in the
page (VMD Main, the OpenGL Display, Graphical Representations, the Molecule File Browser, Labels,
the Hydrogen Bonds plugin, Color Controls, File Render Controls and Movie Maker), and a list
beside the task ticks off each step as the student does it. Nine lessons, 30 exercises, all on
a real 500 ps GROMACS trajectory of magainin 2 in water. Ungraded practice: progress lives in
each student's browser.

The practice VMD is a simulation written for this site (JavaScript plus 3Dmol.js for the 3D
picture). It is not VMD and contains no VMD code. Where it computes something, it follows VMD's
documented rules: bonds by distance (0.6 x the sum of the radii), VMD's selection language,
hydrogen bonds as donor-acceptor distance plus D-H-A angle cutoff (3.0 A and 20 degrees by
default), and .gro then .xtc giving one extra frame.

## Run it locally

```bash
cd ~/Desktop/Code/MIP662_practice_tool/vmd-lab
node serve.mjs                 # http://localhost:8006/  and  http://localhost:8006/admin.html
```

No Node on the Mac? Use the copy inside VS Code:

```bash
ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code" serve.mjs
```

`bash tools/make_app.sh` builds **VMD Lab Dashboard.app** in `~/Desktop/MIP662/Dashboards`. Double clicking it
starts the server (port 8006) and opens the dashboard.

## Edit lessons

`admin.html` (local only, never published) edits `data/lessons.json`: the home page text, each
lesson's reading, and each exercise's task, hints, "Show the steps" text and questions.
**Save** writes the file and keeps a backup in `data/backups/`. **Publish** commits
`data/lessons.json` and pushes.

Two parts of an exercise are JSON, with a reference table in the dashboard:

- **setup**: what the practice VMD has before the student starts, for example
  `{"load": ["magainin2_md.gro", "magainin2_md.xtc"], "reps": [{"selection": "protein", "drawing": "NewCartoon", "coloring": "Structure"}], "frame": 0, "open": ["reps"]}`.
- **checks**: what must be true for the exercise to count as done, each with a `say` line the
  student sees, for example `{"type": "rep", "selection": "resname LYS", "drawing": "Licorice", "say": "A Licorice rep of the lysines"}`.
  Selections in checks compare the atoms picked, so `resid 1 to 3` matches `resid 1 2 3`.

## Tests

```bash
npm test
# or: ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code" tests/run.mjs
```

They check the lessons file and the style rules (no dashes or semicolons, no banned words,
American spelling), compare the browser's .xtc reader with coordinates written by
`gmx trjconv`, test the selection language and hydrogen bond rule, recompute every numeric
answer in the lessons from the trajectory, and test the lesson checks, the server and the Pages
build.

## Check the answers in real VMD

`tools/verify_in_vmd.tcl` loads the same two files into real VMD and prints the numbers the
lessons use, beside the values the site expects. Run it from `data/files/`:

```bash
cd data/files
vmd -dispdev text -e ../../tools/verify_in_vmd.tcl
```

On a Mac the `vmd` program sits inside the app bundle, under `Contents/vmd/` in the VMD app in
/Applications. Its exact file name depends on the version, so look in that folder.

## Data

`data/files/magainin2_md.gro` and `magainin2_md.xtc` come from a 500 ps production run of
magainin 2 (AMBER03, TIP3P, Na+ and Cl-) with the GROMACS visualizer's .mdp files, centered and
made whole with `gmx trjconv -pbc mol -center`. `tools/make_data.sh` records the commands.
`data/reference_t250.gro` is the 250 ps frame written by GROMACS, used only by the tests.

## Publish

See `PUBLISH.md`. The Pages build (`tools/build_pages.sh`) leaves out the dashboard, the server,
the tests and the scripts.
