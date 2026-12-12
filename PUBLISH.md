# Publishing VMD Lab to GitHub Pages

Same setup as Plot Lab and the GROMACS, BindCraft2 and RFD4 sites. The workflow runs the tests,
builds the student pages with `tools/build_pages.sh` (which leaves out `admin.html`,
`js/admin.js`, `serve.mjs`, the tests and the scripts) and adds a `noindex` tag, so the site is
reachable by link but not listed by search engines.

## The short way

```bash
cd ~/Desktop/Code/MIP662_practice_tool/vmd-lab
bash tools/setup_pages.sh
```

It writes `.github/workflows/pages.yml` (a cloud session cannot write that folder), runs the
tests, makes the first commit with your GitHub noreply address, creates the public repo
`bgeiss1/vmd-lab`, turns on Pages with GitHub Actions as the source, starts the first deploy,
and builds the dashboard app. The site lands at <https://bgeiss1.github.io/vmd-lab/> a minute
or two after the Actions run goes green. It is about 16 MB, most of it the trajectory.

## After that

Edit in the dashboard, press **Save**, then **Publish**. Publish commits `data/lessons.json`
and pushes, and the live site updates in about two minutes.

If a Pages run fails, start a new one from the Actions tab (Run workflow) rather than using
"Re-run failed jobs".
