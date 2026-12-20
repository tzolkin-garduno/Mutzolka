MUTZOLKA | GRAPHIC IDENTITY
==========================

Brand name: Mutzolka (wordmark: mutzolka)
Tagline: Flow from sight to sound
Mascot: Octave, the purple octopus

Mutzolka is a piano sight-reading practice app featuring scrolling musical
scores on a grand staff, configurable tempo (BPM), scales and other practice
parameters, and performance feedback on note accuracy and precision.
The Pure Training tab supports focused note-reading drills with a
metronome; the Score Board tab displays practice results and progress.
The Welcome view greets the user and prompts them to enter their name.

Octave represents musical fluency and the coordination needed to turn
written notes into sound. The mascot has a minimalist purple silhouette,
dark eyes, tapered arms and a musical cutaway in its mantle.


DIRECTORY STRUCTURE
===================

graphic_identity/
    README.txt
    brand/                  Wordmark and tagline, without mascot
    front/                  Front-facing Octave compositions
    side/                   Side-facing Octave compositions
    gif/                    Swimming poses, frames and animation
    extra_mascot_views/     Pure Training, Score Board and Welcome variants
    mutzolka_preview.png    Overview of the original static asset pack

All named asset pairs are provided as .png and .svg unless stated
otherwise. The two extensions share the same base filename.

macOS .DS_Store files are incidental system metadata, not visual assets.


1. BRAND
========

Directory: brand/

Base filename                       Dimensions (px)   Content
----------------------------------  ---------------   -------------------
mutzolka_wordmark                    1200 x 285       Brand name only
mutzolka_tagline                     1600 x 125       Tagline only
mutzolka_wordmark_tagline_stack       1200 x 270       Name above tagline

The stacked wordmark is a text-only brand lockup, with the name on top
and the tagline directly underneath. It contains no mascot.

The logo uses the lowercase wordmark "mutzolka" in near-white, with the
uppercase tagline "FLOW FROM SIGHT TO SOUND" in lavender.


2. FRONT-FACING MASCOT
======================

Directory: front/

Base filename                                   Dimensions (px)
----------------------------------------------  ---------------
octave_mutzolka_front_thumbnail                  512 x 512
octave_mutzolka_front_thumbnail_transparent      512 x 512
octave_mutzolka_front_welcome                    1600 x 1200
octave_mutzolka_front_stacked_tagline             1400 x 1200
octave_mutzolka_front_wordmark_above              1400 x 1200
octave_mutzolka_front_horizontal_tagline           1800 x 680


3. SIDE-FACING MASCOT
=====================

Directory: side/

Base filename                                   Dimensions (px)
----------------------------------------------  ---------------
octave_mutzolka_side_thumbnail                   512 x 512
octave_mutzolka_side_thumbnail_transparent       512 x 512
octave_mutzolka_side_welcome                     1600 x 1200
octave_mutzolka_side_stacked_tagline              1400 x 1200
octave_mutzolka_side_wordmark_above               1400 x 1200
octave_mutzolka_side_horizontal_tagline            1800 x 680

Layout guide (applies to both front/ and side/):

  thumbnail          Mascot alone on a solid dark square background.
                     Suitable for thumbnails and app icons.

  thumbnail_transparent
                     Mascot alone on a transparent square canvas.
                     Same size, artwork and placement as the original
                     thumbnail; eyes and musical cutaway remain dark.
                     Suitable for overlaying custom UI backgrounds.

  welcome            Mascot above a purple one-octave piano keyboard.
                     The keyboard includes C through C (eight natural
                     keys, including the repeated tonic) and five
                     accidentals.

  stacked_tagline    Mascot above the wordmark, with the tagline below.

  wordmark_above     Wordmark above the mascot, with no tagline.

  horizontal_tagline Mascot to the left of the wordmark and tagline.


4. SWIMMING ANIMATION
=====================

Directory: gif/

Reference poses (PNG and SVG, 1536 x 1024 px):
    octave_contracted       Arms contracted into a streamlined bundle
    octave_umbrella         Arms expanded into an umbrella-like canopy

Animation source frames (PNG and SVG, 1536 x 1024 px):
    octave_frame_01         Side pose
    octave_frame_02         Beginning of expansion
    octave_frame_03         Partial umbrella
    octave_frame_04         Fully expanded umbrella
    octave_frame_05         Beginning of contraction
    octave_frame_06         Partial contraction
    octave_frame_07         Fully contracted
    octave_frame_08         Beginning of re-expansion
    octave_frame_09         Partial umbrella
    octave_frame_10         Fully expanded umbrella

Additional files:
    octave_swimming_sequence.gif       Final animated mascot
    octave_swim_sequence_preview.png   Contact sheet of all ten poses
    README.txt                         Source-frame documentation

The animation presents the opening and closing motion of Octave's arms,
inspired by the swimming action of an octopus. The mantle, eye and musical
cutaway remain aligned throughout. One arm is partly occluded in the
side-facing and contracted reference poses and emerges during expansion.

Final GIF playback order:
    01, 02, 03, 04, 05, 06, 07, 08, 09, 10,
    09, 08, 07, 08, 09, 10, 09, 08, 07

    Canvas dimensions: 1536 x 1024 px
    Numbered source frames: 10
    Playback frame count: 19
    Duration per frame: 120 ms
    Duration per loop: 2.28 seconds
    Looping: Infinite

The GIF uses the source frames directly, without added interpolated frames.
The final contracted pose returns to the initial side pose when the loop
restarts. The standalone contracted and umbrella references are retained
separately from their aligned animation-frame versions.


5. EXTRA MASCOT VIEWS
=====================

Directory: extra_mascot_views/

Base filename                       Dimensions (px)   App tab
----------------------------------  ---------------   -------------------
octave_pure_training                 1024 x 1024      Pure Training
octave_progress                      1024 x 1024      Score Board
octave_welcome                       1024 x 1024      Welcome

Pure Training
    Octave holds a traditional mechanical metronome with two arms,
    gripping the upper side and supporting the base. This variant
    symbolizes focused note recognition, tempo and disciplined practice.

Score Board
    Octave studies a compact performance chart with rising bars and an
    ascending arrow. The mantle tilts toward the chart, the eyes are
    wider, and the arms curl into compact spirals. This variant represents
    curiosity, evaluation and progress over time.

Welcome
    Octave greets the user with a subtle smile and one raised, stair-
    shaped waving arm with an upward-pointing rounded tip. Two motion
    marks sit to the right of that tip; the seven remaining arms form
    independent resting coils, each with a single tip. This variant is
    intended for the name-entry and initial greeting view, distinct from
    the keyboard-based welcome compositions in front/ and side/.

All three views retain the musical mantle, solid dark eyes, tapered arms and
minimalist visual language of the original mascot. They contain no wordmark
or tagline. Each is supplied as a matching PNG and true vector SVG, with
a purple mascot (#6A1F9F) on an opaque dark background (#100C21).
Use the assets as tab illustrations, section icons or onboarding artwork.


6. COLOURS AND TYPOGRAPHY
=========================

Static brand and mascot compositions:
    Octave purple       #6A1F9F
    Dark background     #100C21
    Wordmark            #FAF8FF
    Tagline lavender    #C28DF0
    Keyboard light      #A879D0
    Keyboard dark       #432063

Animation sequence:
    Octave purple       #7612AF
    Dark background     #0E071F

The animation frames use the side-reference palette, which differs slightly
from the standardized static asset palette. The original source poses are
retained as supplied; their colors need not match every static composition.

Typography: Inter Bold, converted to vector outlines in the static SVGs.
No font installation is required to display the supplied logos.


7. FILE FORMATS AND INTEGRATION
===============================

SVG
    Scalable vector source assets for high-DPI interfaces and further
    design work. Prefer SVG when supported by the app.

PNG
    Raster exports at the sizes listed above, appropriate for app icons,
    image views and platforms that do not support SVG.

GIF
    Ready-to-use animated raster asset. Use the existing playback sequence
    for the swimming mascot or the individual frames for custom playback.

Original thumbnails and the extra mascot views use an opaque dark
background. The transparent thumbnail variants and other static layouts
have transparent space around their artwork, while the eyes and musical
cutaway retain a dark fill. The swimming animation and its source frames
also use an opaque dark background. Use the wordmark and tagline over a dark
surface to preserve contrast.

The root preview is an overview of the original static asset pack, not a
complete preview of the later stacked wordmark, transparent thumbnails,
extra mascot views and animation additions.
The GIF preview is a separate contact sheet in gif/.


8. INVENTORY
============

    brand/               6 image files (3 PNG + 3 SVG)
    front/              12 image files (6 PNG + 6 SVG)
    side/               12 image files (6 PNG + 6 SVG)
    gif/                26 image files (13 PNG + 12 SVG + 1 GIF)
    extra_mascot_views/   6 image files (3 PNG + 3 SVG)
    root                 1 preview PNG

    Total:              63 image files
                        2 README.txt documents
                        (excluding .DS_Store files)

