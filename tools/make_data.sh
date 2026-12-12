#!/usr/bin/env bash
# How data/files/magainin2_md.gro and magainin2_md.xtc were made. Run from a folder that holds
# the finished production run (longmd.tpr and longmd.xtc), with GROMACS on the PATH:
#
#   bash tools/make_data.sh /path/to/run /path/to/vmd-lab/data/files
#
# The run itself: magainin 2 (ideal helix, GIGKFLHSAKKFGKAFVGEIMNS), AMBER03, TIP3P water,
# 0.15 M NaCl plus neutralizing ions, the same .mdp files as the GROMACS visualizer
# (pr.mdp 50 ps restrained, short_md.mdp 50 ps, long_md.mdp 500 ps with a frame every 5 ps).
# The 2026-12-11 copy ran on 4 CPU cores with GROMACS 2023.3 in about an hour.
set -euo pipefail
RUN="${1:?give the run folder}"
OUT="${2:?give the output folder}"
cd "$RUN"
# 1 = Protein for centering, 0 = System for output. -pbc mol keeps every molecule whole and
# -center puts the peptide in the middle of the box, so it never splits across an edge.
printf '1\n0\n' | gmx trjconv -f longmd.xtc -s longmd.tpr -pbc mol -center -ur compact -o "$OUT/magainin2_md.xtc"
# frame 0 of that trajectory as the structure file VMD loads first
printf '0\n' | gmx trjconv -f "$OUT/magainin2_md.xtc" -s longmd.tpr -dump 0 -o "$OUT/magainin2_md.gro"
# a few frames as .gro text, which the tests compare with the browser's .xtc reader
printf '0\n' | gmx trjconv -f "$OUT/magainin2_md.xtc" -s longmd.tpr -dump 250 -o "$OUT/../reference_t250.gro"
ls -la "$OUT"
