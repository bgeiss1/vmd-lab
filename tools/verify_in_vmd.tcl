# Checks the numbers VMD Lab uses against real VMD. Run it from the folder that holds
# magainin2_md.gro and magainin2_md.xtc:
#
#   vmd -dispdev text -e verify_in_vmd.tcl
#
# Each line prints what VMD says beside what the site expects. Send Claude any line marked
# DIFFERENT, so the site can match real VMD.

proc report {what vmd expected {tol 0}} {
  if {[string is double -strict $vmd] && [string is double -strict $expected]} {
    set same [expr {abs($vmd - $expected) <= $tol + 1e-9}]
  } else {
    set same [expr {$vmd eq $expected}]
  }
  puts [format "%-52s VMD %-14s site %-14s %s" $what $vmd $expected [expr {$same ? "same" : "DIFFERENT"}]]
}
proc count {sel} { set a [atomselect top $sel]; set n [$a num]; $a delete; return $n }
proc idx {sel} { set a [atomselect top $sel]; set i [$a get index]; $a delete; return $i }

mol new magainin2_md.gro type gro waitfor all
mol addfile magainin2_md.xtc type xtc waitfor all
set nf [molinfo top get numframes]
puts "\n==== VMD Lab check, [vmdinfo version] ===="

report "atoms"                                  [molinfo top get numatoms] 35315
report "frames after .gro + .xtc"               $nf 102
set all [atomselect top all]
report "residues (VMD residue numbering)"       [llength [lsort -unique -integer [$all get residue]]] 11707
report "fragments"                              [llength [lsort -unique -integer [$all get fragment]]] 11685
$all delete
foreach {sel n} {
  protein 357
  water 34911
  ion 47
  "resname NA" 22
  "resname CL" 25
  "name CA" 23
  "resname LYS and name CA" 4
  "protein and noh" 174
  "protein and not hydrogen" 174
  "backbone" 93
} { report "count: $sel" [count $sel] $n }
report "helix CA (STRIDE in VMD, may differ by 1 or 2)" [count "helix and name CA"] 15
set a [atomselect top "resid 7"]; report "resname of resid 7" [lindex [$a get resname] 0] HIS; $a delete

foreach {f n} {0 148 101 165} {
  set a [atomselect top "same residue as (water and within 3 of protein)" frame $f]
  report "whole waters within 3 A of protein, frame $f" [expr {[$a num] / 3}] $n
  $a delete
}

set ca1 [idx "resid 1 and name CA"]; set ca23 [idx "resid 23 and name CA"]
set e2e [measure bond [list $ca1 $ca23] first 0 last [expr {$nf - 1}]]
report "CA1-CA23 distance, frame 0"             [format %.2f [lindex $e2e 0]] 37.30 0.01
report "CA1-CA23 distance, largest"             [format %.2f [tcl::mathfunc::max {*}$e2e]] 38.30 0.01
set o5 [idx "resid 5 and name O"]; set n9 [idx "resid 9 and name N"]
report "O5-N9 distance, frame 0"                [format %.2f [measure bond [list $o5 $n9] frame 0]] 2.92 0.01
report "N-CA-C angle residue 10, frame 0"       [format %.1f [measure angle [list [idx "resid 10 and name N"] [idx "resid 10 and name CA"] [idx "resid 10 and name C"]] frame 0]] 115.3 0.1

set p [atomselect top protein frame 0]
report "HBonds in protein, frame 0, 3.0 A 20 deg" [llength [lindex [measure hbonds 3.0 20 $p] 0]] 2
report "HBonds in protein, frame 0, 3.5 A 20 deg" [llength [lindex [measure hbonds 3.5 20 $p] 0]] 7
set mx 0
for {set f 0} {$f < $nf} {incr f} {
  $p frame $f
  set c [llength [lindex [measure hbonds 3.0 20 $p] 0]]
  if {$c > $mx} { set mx $c }
}
report "HBonds in protein, most in one frame"   $mx 8
$p delete

# the Hydrogen Bonds plugin itself, with residue pair details, as in lesson 7
package require hbonds
set p [atomselect top protein]
hbonds -sel1 $p -frames all -dist 3.0 -ang 20 -type pair -plot no -writefile yes -outfile vmdlab_hbonds.dat -detailout vmdlab_hbonds_details.dat
$p delete
set fh [open vmdlab_hbonds_details.dat]; set lines [split [read $fh] "\n"]; close $fh
puts "\nPlugin residue pairs (site expects first row VAL17-Main to GLY13-Main at 48.03921568627451%):"
foreach l [lrange $lines 0 6] { puts "  $l" }

set p [atomselect top protein]; set w [atomselect top water]
hbonds -sel1 $p -sel2 $w -frames all -dist 3.0 -ang 20 -plot no -writefile yes -outfile vmdlab_hbonds_water.dat
$p delete; $w delete
set fh [open vmdlab_hbonds_water.dat]; set tot 0; set n 0
foreach l [split [read $fh] "\n"] { if {[llength $l] == 2} { incr tot [lindex $l 1]; incr n } }
close $fh
report "protein-water H-bonds, mean per frame"  [format %.1f [expr {double($tot) / $n}]] 16.9 0.1
puts "\nDone. The plugin also wrote vmdlab_hbonds*.dat in this folder. You can delete them."
quit
