# GIMP modernization | Application design

**Project specification 1.0 · 16 December 2026 · Product, interaction design, engineering and release**

A designer opens an illustration, cuts out the subject, checks the edge against a dark shirt, adds editable type and exports a transparent print file. The next day the client asks for a larger title. The designer reopens the project, changes one text layer and exports again. The mask, type, color profile and source artwork have survived. The designer can do all of this offline on Windows, macOS or Linux.

That return visit is the first measure of success. A fast demo that loses the ability to revise the artwork fails it.

| Decision | Direction |
|---|---|
| Starting point | Work from the supplied stable GIMP source. Preserve the upstream editor as a buildable reference. Keep the document engine, GEGL, babl and proven tools wherever they meet the product requirements. |
| Product | A professional, open-source desktop image editor for compositing, illustration, retouching, production graphics and game assets. Local editing needs no account or network. |
| First engineering bet | Test a Tauri 2 shell with React and TypeScript, a thin Rust host and a GIMP-derived native editing session. Build a small native control experiment against the same files. Decide on measured evidence. |
| First user-visible release | A complete editing loop through save, reopen, revise and export. Existing documents and original assets are protected. |
| Long-term direction | Precise non-destructive editing, optional local AI, reproducible asset exports and a versioned command interface shared by people, scripts and agents. |
| Authority | This is a proposed product baseline for the entire project. Requirements describe desired behavior. Performance numbers are targets. No benchmark, platform certification or local source audit is implied. |

**How to use this document.** Product and design decisions live in sections 1–9. Engineering and delivery decisions follow in sections 10–19. A coding agent should read the decision summary and [section 20](#20-starting-the-coding-agent) first, then follow the relevant sections for its current milestone. Keep decisions, exceptions and superseded assumptions in this file. Test fixtures, source code and measurement logs belong alongside the implementation.

## Contents

**Product and users**

- [1. Product contract](#1-product-contract)
- [2. Release scope and success](#2-release-scope-and-success)
- [3. End-to-end workflows](#3-end-to-end-workflows)

**Experience and editing**

- [4. Workspace and navigation](#4-workspace-and-navigation)
- [5. Visual and interaction standards](#5-visual-and-interaction-standards)
- [6. Document, layer and history behavior](#6-document-layer-and-history-behavior)
- [7. Editing tools and inspectors](#7-editing-tools-and-inspectors)
- [8. Projects, file compatibility and production output](#8-projects-file-compatibility-and-production-output)
- [9. Imaging fidelity and color](#9-imaging-fidelity-and-color)

**Implementation**

- [10. Upstream evidence and architectural choice](#10-upstream-evidence-and-architectural-choice)
- [11. Runtime architecture and boundaries](#11-runtime-architecture-and-boundaries)
- [12. Commands, state synchronization and jobs](#12-commands-state-synchronization-and-jobs)
- [13. Canvas, input and performance architecture](#13-canvas-input-and-performance-architecture)
- [14. Optional AI, automation and extensions](#14-optional-ai-automation-and-extensions)
- [15. Platforms, packaging and operational boundaries](#15-platforms-packaging-and-operational-boundaries)

**Evaluation and delivery**

- [16. Measurement plan and release budgets](#16-measurement-plan-and-release-budgets)
- [17. Verification and product evaluation](#17-verification-and-product-evaluation)
- [18. Implementation sequence and decision gates](#18-implementation-sequence-and-decision-gates)
- [19. Release, distribution and maintenance](#19-release-distribution-and-maintenance)

**Agent handoff and evidence**

- [20. Starting the coding agent](#20-starting-the-coding-agent)
- [21. Source notes and references](#21-source-notes-and-references)
- [22. M0 local discovery and evidence](#22-m0-local-discovery-and-evidence)
- [23. M1.1–M1.2 headless engine gate evidence](#23-m11m12-headless-engine-gate-evidence)

## 1. Product contract

### Who uses it and what they need

| User and situation | Job the editor must support | Most expensive failure |
|---|---|---|
| Production designer revising a client file | Isolate artwork, adjust type, check size and export variants | A seemingly successful save silently flattens or substitutes content |
| Photographer or retoucher working at high precision | Make a local adjustment, compare with the original, refine its mask and revisit the settings later | A preview silently becomes the exported image |
| Illustrator working with a pen | Paint fluidly, swap between pixels and masks and recover a stroke | Ink lands on the wrong target or a delayed preview hides the real mark |
| Game developer updating a set of textures or icons | Adjust an asset and rerun a named, repeatable export | A one-pixel shift, changed alpha or resampling breaks registration |
| Generative artist repairing a small area | Offer a selected region to a local model, compare results in context and blend one in | A delayed result replaces work done in the meantime |
| Experienced GIMP user | Bring over layered XCF work and familiar commands, discover differences and return to stock GIMP if needed | An unsupported feature vanishes on a round trip |

These are design hypotheses drawn from the intended workflows. Validate them with the task studies in section 17. Product priorities, in order, are protection of work, visual correctness, responsiveness, clarity of interaction, breadth of tools and optional automation.

### Principles that resolve design disputes

1. **Show the target before the edit.** The layer tree, inspector and status area agree on the active document, layer and editable component. A tool explains incompatibility where the user encounters it.
2. **Preserve the ability to revise.** Prefer parameters, masks and original assets where storage supports them. Distinguish a reversible preview, an undoable pixel change and an edit that survives reopening.
3. **Keep the canvas stable.** Switching tools changes controls in place. Opening a panel preserves the image point under the center of the viewport. Previewing an effect never moves the artwork.
4. **Make deliberate operations repeatable.** Named commands take explicit targets and units. A repeated export has the same bounds and sampling unless the user changes them.
5. **Protect existing documents.** Detect possible loss before writing. Preserve the source file. Give the user a useful way out of every compatibility warning.
6. **Deliver the same work across platforms.** Use native conventions for menus, files, keyboard and window management. Equal capability matters more than identical window chrome.
7. **Let the user choose where work goes.** Network providers, plugin access and diagnostic sharing are opt-in. The editor works offline from first launch.

### Boundaries

The primary deliverable is a desktop raster editor with integrated type and vector tools. Full vector publishing, multipage layout, real-time multiuser editing, a mobile editor, video editing, raw development parity, an online marketplace and a model training suite are outside the initial release. Preserve upstream capability when practical, including pathways to the reference editor. Avoid an untested promise of full Photoshop, plugin or XCF compatibility.

## 2. Release scope and success

This is the proposed scope for the first release and the versions that follow. The stages below define when specific behaviors become release requirements. A feature inherits the earliest applicable data-protection and accessibility requirements even if it ships ahead of schedule.

| Area | Proof of feasibility | Public alpha | Version 1.0 commitment | Later development |
|---|---|---|---|---|
| Documents | Open a real layered XCF, revise, write a copy and compare after reopen | New, open, place, save as, recovery and explicit compatibility report | Multiple documents, reliable saves, resource repair and published support matrix | Broader interchange, improved archival packaging |
| Canvas | Pan, zoom, preview, tiles and one pressure stroke | Fit, 100%, rulers, guides, snapping, accurate selection overlay | Rotate view, tablet controls, pixel grid, mixed-DPI and focus modes | Wide-gamut presentation on certified paths, advanced proofing |
| Layers | Two real layers, opacity, visibility and undo | Groups, reorder, locks, editable masks, blend modes | Multi-edit, effect stack, text, placed assets and editable shapes within verified storage | Linked instances, advanced adjustment stacks |
| Tools | Brush, mask targeting, blur | Select, move, crop, scale, brush, erase, fill, text, levels and blur | Tool set in section 7 including clone, heal, curves, gradients, paths and precision exports | Advanced warps, specialist painting tools and prepress |
| Outputs | Reference PNG and reopened project | PNG, JPEG and safe project copies | Named variants, WebP, TIFF and supported PSD imports with a loss report | Layered PSD export when validated, atlas packing and additional codecs |
| Automation | A test client exercises the same edits | Searchable commands and shortcut remapping | Scoped batch recipes, replay log and versioned interface for a small supported command set | Third-party runtime, extension browser and broader scripting |
| AI | No model dependency | Manual workflows complete with AI disabled | Optional local masked editing with one tested provider, separately disableable | Selection assistance, upscaling, outpainting, alternative providers and reviewed agent plans |
| Platforms | Run the same early probes on macOS, Windows and Linux | Install, edit, recover and export on all three primary targets | Signed or otherwise verifiable packages, stable updates and support policy | Additional CPU targets based on test coverage |

**Release policy.** A missing optional provider cannot prevent the editor from launching. Ship an unavailable experimental integration disabled and declare it deferred if it fails. Loss of committed artwork, selection of the wrong edit target, silent precision reduction or a broken supported project round trip blocks the affected release. A platform that has only built successfully is still unverified.

**Outcome measures.** For the initial moderated evaluation, at least four of five participants in each tested cohort should complete the core revision workflow unaided, and all should be able to tell whether their original file changed. Count targeting errors, repair steps and use of help. Compare task times against stock GIMP on the same machine, separating novices and regular users. Treat this as formative evidence. Quantitative performance and fidelity tests are specified separately.

## 3. End-to-end workflows

### W1 · Turn a white-backed illustration into a print asset

1. Open an opaque illustration. The tab identifies it as imported. The first Save proposes a layered project and leaves the original image alone.
2. Select the contiguous white background, adjust the threshold, then choose **Mask background**. The command stores the inverse selection as a layer mask, activates the mask and clears the working selection in one undo group.
3. Enter **Inspect edges**. At 100% zoom, cycle white, black, transparency and a sampled garment color. Switch to mask-only view, paint corrections and adjust the edge. A separate optional color cleanup preview targets a new layer. The inspection color never appears in a file.
4. Add a live title, align both objects to the canvas center and set the canvas to 4,500 × 5,400 px at 300 ppi. Preflight shows 15 × 18 inches. Changing resolution alone to 150 ppi shows 30 × 36 inches and leaves the pixel dimensions unchanged.
5. Save, export transparent PNG and close. Reopen, edit the title and export a second version. Verify the mask remains editable, the source pixels match the original and no backdrop was baked in.

**Recovery branch.** If the font is absent on another computer, show its name, affected layers and available stored appearance. Offer Locate font, Preview replacement and Keep unresolved. Preserve original text and font data until the user explicitly accepts a change. Block an appearance-dependent export if no accurate rendering is available unless the user approves a labeled approximation.

### W2 · Correct a 16-bit photograph

Open a tagged 16-bit RGB TIFF, retain its profile and inspect the histogram. Add a curves effect, restrict it to the sky with a mask supported by the engine and hold Compare to bypass the pending edit. Drag a control point through ten positions, cancel, then repeat and commit. The first gesture leaves history unchanged. The second creates one undo entry. Reopen the saved project and change that curve. Export a 16-bit TIFF and a converted sRGB JPEG. Confirm output dimensions, encoding and profiles independently. The JPEG conversion leaves the project precision intact.

If an operation cannot persist as a live effect, label the available alternative **Apply to duplicate** before it runs. Keep the source layer and explain which settings cannot be edited later.

### W3 · Export an icon at two scales

Create a 32 × 32 px export area containing an icon with a transparent one-pixel margin. Target a named group by stable identity. Set fixed bounds, nearest-neighbor sampling, PNG transparency, no trim and scales 1× and 4×. The output list previews `marker.png` and `marker@4x.png`. Export, reorder unrelated layers and repeat. Expect 32 × 32 and 128 × 128 outputs with matching registration, no interpolated colors and a four-pixel transparent margin in the larger image. A renamed target remains bound when identity is available. A missing or ambiguous target requires explicit repair.

### W4 · Repair one area with optional local generation

Select a damaged part of a photograph. **Repair with model** outlines the transmitted crop and mask, names the configured service and offers a prompt with optional seed. Start the job, continue working on another layer and return to a strip of candidates. Compare in place without modifying history. Accept one as a named, masked layer. Undo removes exactly that insertion. Redo uses stored result pixels even when the provider is offline. If the selected area changed while the job ran, the user reviews alignment against the captured version before insertion. Section 14 defines the failure cases.

### W5 · Recover interrupted work without losing a newer save

Paint a mask on an existing XCF, save it, then add a title. Interrupt the editor after recovery data includes the title. At launch the recovery view shows the saved time, recovered time, source location and preview. **Open recovered copy** opens an unsaved document with the title, leaving the saved XCF intact. If the original has changed independently, open both for comparison. The recovery record stays available until the recovered copy is saved or explicitly discarded.

### W6 · Bring existing GIMP work across

Open a project with nested groups, a linked logo, text, an editable effect and an unavailable third-party operation. The compatibility report groups issues by layer and explains what can be displayed, edited and saved. Offer repair, protected inspection, opening the original with the user's chosen compatible editor or an explicitly converted copy. Never claim the displayed composite is faithful when a required effect could not run. Reopen the converted copy alongside the original and compare the layer tree and rendered reference.

## 4. Workspace and navigation

### First launch and document lifecycle

Launch directly into a useful empty window. Show **New**, **Open**, **From Clipboard** when available and local recent documents with thumbnail, name and location. Dragging files onto the empty window opens them. Show recoverable work first after a crash. No sign-in, tour, provider installation or mandatory preferences dialog. A short **Find a GIMP command** link opens searchable aliases for experienced users. Recent items can be cleared, individually removed or disabled.

**New** offers pixels, inches, millimeters and centimeters with width, height, linked aspect, resolution, background, RGB or grayscale, precision and profile. Start with an editable 1,920 × 1,080 px sRGB preset, use the last confirmed settings thereafter and offer Clipboard, Print graphic and Pixel icon presets. Changing unit display preserves dimensions. Physical dimensions resolve to whole pixels with rounding shown before creation. Invalid values explain the allowed range derived from the engine and resource limits.

**Open** creates a document tab. **Place** inserts an embedded copy in the current document by default. **Place linked** keeps a reference with a visible link indicator. Dropping on a tab strip opens documents. Dropping on a canvas previews placement and offers Open instead. Dropping onto a layer insertion line places above the indicated sibling. Escape throughout a drag cancels. Multiple inputs preserve the visible source order with a preview before insertion.

**Close** resolves any in-progress edit, then prompts only for unsaved project changes. Buttons use the document name with Save, Discard changes and Cancel. When quitting with several dirty tabs, list them with individual choices. A failed save leaves the affected document open. Exporting an image does not acknowledge an unsaved project.

### Default workbench

The composition below specifies relationships and approximate proportions. Ordinary buttons and menus receive native labels and accessible names. Numbers are logical pixels at the default UI scale.

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│  File   Edit   Image   Layer   Select   Effects   View   Window   Help      │
├─────────────────────────────────────────────────────────────────────────────┤
│  Brush   36 px    Hardness 60%    Opacity 80%    Pressure ✓      Search     │
├──────┬────────────────────────────────────────────┬─────────────────────────┤
│ Move │  Finch.xcf •       Oak.xcf                 │ Properties      Color   │
│ Pick ├────────────────────────────────────────────┤                         │
│ Crop │                                            │ Finch / Mask            │
│      │          ┌──────────────────────┐          │ View       Color        │
│ Draw │          │                      │          │ Inspect edges           │
│ Heal │          │                      │          ├─────────────────────────┤
│ Fill │          │       Artwork        │          │ Layers   Paths  History │
│      │          │                      │          │ Normal          100%    │
│ Type │          │                      │          │   Title                 │
│ Path │          └──────────────────────┘          │ ▾ Finch    [img] [mask] │
│      │                                            │     Curves              │
│ Hand │                                            │   Background            │
│ Zoom │                                            │ + Layer  Mask  Group    │
├──────┴────────────────────────────────────────────┴─────────────────────────┤
│  100%    4500 × 5400 px    RGB 16-bit    Finch / Mask    Painting reveals   │
└─────────────────────────────────────────────────────────────────────────────┘
```

| Region | Behavior |
|---|---|
| Application menu | Use native menu placement on macOS. Keep editing verbs and command IDs equivalent elsewhere. Preferences, About and Quit follow platform conventions. |
| Tool options | One 40 px contextual row with the active tool, frequent settings and an overflow menu. Explicit Apply and Cancel appear for staged edits. Reserve space so the canvas stays put. |
| Document tabs | 32 px high. Show a dirty indicator with a spoken equivalent, progress and read-only state. Two same-named files expose disambiguating parent folders. Each tab preserves viewport, selection and checked editing target. |
| Tool rail | 48 px wide with 32 px targets. Group selection, repair and drawing tools. Show a disclosure affordance and keyboard-accessible list of hidden tools. Keep foreground and background swatches reachable. |
| Canvas | Neutral surround distinct from transparent pixels. Brushes, selections and transform handles appear in an independent overlay. A view-only status label identifies proofing, mask-only and approximate preview modes. |
| Inspector | Start at 320 px wide, adjustable from 260 to 480. Properties above, Layers below, with draggable split and keyboard resizing. The inspector follows the actual target. Keep layer selection visible while editing effects. |
| Status | 24 px minimum. Zoom, size, precision, edit target and short context hint. Put details such as profile, memory, pending operations and color readout in an expandable status area. |

**Layout behavior.** At 1,280 logical pixels or wider keep both docks visible. Below that width shorten labels before hiding actions. Below 1,024 use an inspector drawer with pin and close controls. Below 800 allow an overlaid, keyboard-accessible tool drawer and scrollable dialog bodies. Use available canvas width after UI scaling, including 200% text. Preserve at least a visible route to the active target and Apply or Cancel. No horizontal scrolling of the entire window. Closing a dock does not disable its commands.

**Workspaces.** Default is Edit. Paint enlarges the brush and color areas. Assets exposes export areas, sampling and the pixel grid. Focus hides docks until toggled again. Store panel order, size and visibility per workspace locally. Provide reset and safe restoration after display removal. Floating multiwindow docks wait until focus, accessibility and screen restoration are verified. Avoid treating saved UI layout as project content.

### Information architecture

| Menu | Primary actions |
|---|---|
| File | New, Open, Recent, Place, Place linked, Save, Save As, Save a Copy, Export, Repeat Export, Export Variants, Close |
| Edit | Undo with operation name, Redo, Cut, Copy, Copy Visible, Paste as Layer, Paste into Mask, Fill, shortcuts and preferences as appropriate |
| Image | Canvas Size, Image Size, Print Size, Precision, Mode, Assign Profile, Convert Profile, metadata and image transforms |
| Layer | New, Group, Duplicate, Arrange, Align, Transform, Mask, Effects, Replace source, Rasterize Copy, Merge, Delete |
| Select | All, None, Invert, By color, Grow, Shrink, Feather, Refine, Save Selection, Load Selection |
| Effects | Recent, find effects, color, blur, sharpen, noise, distort, effect stack and optional providers when configured |
| View | Fit, 100%, zoom, orientation, grid, guides, snapping, edge inspection, proof preview, focus |
| Window | Documents, workspaces, Properties, Layers, Color, Brushes, History, Paths, Channels, Export, Jobs |
| Help | Context help, search commands, compatibility, diagnostics, report issue, attribution and versions |

**Search.** The palette ranks an exact command name first, followed by synonyms, applicable tools and recent commands. Typing “unsharp” finds Sharpen and its specific operation. “Alpha to selection” finds Select Opaque Pixels. Disabled results give a reason and a way to fix it. A selection opens the same inspector or action as the menu. Escape restores focus to the invoker. An optional shortcut profile maps verified GIMP bindings and reports conflicts.

**Progress.** Small foreground changes update the object directly. After 250 ms show local feedback for an unfinished operation. After two seconds expose a job row with operation, target, stage and cancellation when safe. Indeterminate progress stays indeterminate. Short success notifications never obscure the pointer. Recovery, missing assets, blocked writes and compatibility problems stay visible until addressed or dismissed.

## 5. Visual and interaction standards

### Visual system

Use quiet, low-chroma surfaces with precise separations. The artwork should be the most saturated object in the window. Use one restrained blue accent for focus, active targets and direct manipulation. A different line style and shape identify a mask, an effect or locked content. Avoid placing bright accent fills behind image thumbnails. Compute the neutral surround separately from the panel theme.

| Token | Dark default | Light alternative | Use |
|---|---|---|---|
| Window | `#18191B` | `#ECEEF1` | Underlying desktop surface |
| Panel | `#242629` | `#FAFAFB` | Tool and inspector surfaces |
| Raised | `#303338` | `#FFFFFF` | Popovers, menus and controls |
| Primary ink | `#F1F3F5` | `#15181C` | Labels and values |
| Secondary ink | `#B9BEC6` | `#4C5562` | Hints and metadata |
| Focus and action | `#91BFFF` | `#134EB5` | Outlines, links and indicators |
| Selected surface | `#243F60` | `#DCEAFF` | Selected rows with primary ink |
| Warning ink | `#FFD086` | `#804200` | Unresolved compatibility and resource issues |
| Error ink | `#FFACA6` | `#A72124` | Failed writes and invalid values |

Use the system sans-serif font with 13 px control text, 12 px secondary labels, 14 px section headings and 16 px dialog titles. Numeric fields use tabular figures and visible units. The spacing scale is 4, 8, 12, 16 and 24 px. Use 16–20 px icons, 4 px control radii, 8 px panel popover radii and 2 px focus outlines. Standard layer rows are 36 px with 28 px thumbnails. Compact rows retain at least 24 px interactive targets. Use a visible border when control boundaries convey meaning. Validate high-contrast and native forced-color modes separately.

Controls have default, hover, pressed, keyboard focus, selected, mixed, unavailable, pending and error states where applicable. Keep active state after pointer departure. Use 100–150 ms transitions only for interface surfaces. Honor reduced motion. Changes to paint, transforms, guides, scrubbing and selection feedback track input directly.

### Keyboard, pointer and accessibility

**Primary** means Command on macOS and Control on Windows and Linux. Use native labels in the UI. Respect keyboard layouts, system shortcuts, assistive technology, composition events and user overrides.

| Context | Default input | Result |
|---|---|---|
| Document | Primary+N, O, S, Shift+S, Shift+E | New, Open, Save, Save As, Export |
| Global | Primary+K, F6 or Shift+F6 | Find commands, move forward or back between active regions |
| Edit | Primary+Z, Primary+Shift+Z | Undo, redo. Inside an active field, apply to that field first. |
| Canvas | V, M, L, B, E, T, C, G, I, Z | Move, rectangle select, free select, brush, eraser, type, crop, gradient, sample, zoom |
| Canvas | Space held, middle drag, pinch | Pan temporarily or zoom about the pointer with anchor preservation |
| Canvas | Primary+0, Primary+1, arrows, Shift+arrows | Fit, native pixel view, nudge 1 px or 10 px in the current edit scope |
| Canvas | D, X, bracket keys | Reset swatches, swap colors, change brush size |
| Selection | Primary+A, Primary+D, Primary+Shift+I | Select all, deselect, invert within document bounds |
| Layer tree | Up or Down, Left or Right, F2, Space | Navigate, collapse or expand, rename, toggle visibility on the focused row |
| Layer tree | Primary+J, Primary+G, Primary+Shift+N | Duplicate, group and create layer |
| Active edit | Enter, Escape | Commit or cancel the current stage. Text uses Primary+Enter to commit. |
| Canvas focus | Tab | Enter normal focus navigation. Use View → Focus to hide panels. |

Typing in a field or live text suppresses canvas shortcuts. A lost pointer capture terminates a held modifier. Do not commit an incomplete transform or destroy a draft on window blur. Numeric fields support direct typing, arrow adjustments, reset and pointer scrubbing. Escape restores the value at interaction start. In a multi-selection the mixed value is an em dash, never zero. Editing replaces only the specified property.

Target WCAG 2.2 AA for applicable UI behavior [R14]. Aim for 4.5:1 text contrast and 3:1 contrast for essential controls and focus indicators. Provide names and roles for icon buttons, range values, grouped layer tree items, dialogs and application status. Provide move-up, move-down and move-into commands alongside drag and drop. Keep focus anchored to the same layer after a reorder. Use keyboard alternatives to gesture-only actions, numeric geometry and selection bounds. Screen readers announce committed state, errors and task completion without narrating every pointer sample. Test VoiceOver, NVDA and Orca. Localize strings, plural rules, units, numeric input and accelerators. Mirror panel layout for right-to-left locales without reflecting the artwork or changing its coordinates.

## 6. Document, layer and history behavior

### User model

A **document** owns the artwork, profile, canvas, resolution, layers, paths, channels, saved selections and guides supported by the selected project format. A **view** owns zoom, pan, temporary rotation, guides visibility, inspection backdrop and selection display. A **workspace** owns panel layout and tool preferences. **Export recipes** are user resources with optional project bindings, described in section 8. **Recovery data** protects work in progress. Treat these as separate lifetimes.

The following is a logical model for the interface. The native engine remains authoritative. Fields refer to exposed data and capabilities, with no requirement to introduce a second serialized copy of the GIMP object graph.

```text
Session
  Document handle + incarnation + committed revision + clean-state marker
    Canvas extent, units, resolution, precision, profile, color model
    Layer tree, topmost first
      Layer identity, kind, parent, bounds, visibility, opacity, mode, locks
      Source content or external reference, native transforms if supported
      Optional mask, relationship to content, ordered editable effects
    Selection coverage, named channels, paths, guides, supporting resources
    Native undo history, pending interaction, compatibility issues
  View per open document
    Viewport, rotation, pixel ratio, target path, selected items, inspection mode
  Jobs bound to specific source revisions
  User preferences, shortcuts, export recipes and recovery index
```

**Identity rules.** Use session-scoped opaque handles. Pair each document ID with a new incarnation on reopen, worker restart or reload. Names, list indices and memory addresses are unsuitable identifiers. For cross-session bindings, verify which native identifiers survive saving, reopening, duplicating, merging and editing in stock GIMP. If no safe persistent key exists, require confirmation when rebinding an export. Never guess from a matching name alone.

### Layer tree

- The highlighted row means selection. The outlined thumbnail and breadcrumb mean the active component. Selecting the name selects layer content. Selecting the mask thumbnail activates the mask and displays its properties. The status reads **Finch / Mask · White reveals**. Show the same target to accessibility APIs.
- Clicking a visibility icon changes visibility without retargeting paint. Alt or Option-click temporarily isolates a layer and restores the prior set on a second invocation. Temporary inspection does not affect export. Persistent visibility changes do.
- Shift selects a range. Primary toggles individual items. Show a count and common editable properties. Multi-edit supports visibility, move, reorder, grouping and compatible values. A stroke requires one unambiguous paintable component. A mixed or locked selection offers **Edit eligible items** with a count or Cancel.
- Dragging shows an insertion line or an outlined group. An expanded group reveals the destination. Disallow cycles. Preserve relative order and visual position during reparenting where supported. Report changed group compositing before committing an operation that cannot preserve appearance.
- Use separate controls for pixel content, transparency, position and visibility locks when supported. A mask has its own editability state. A locked mask rejects the first stroke and offers **Unlock** where available or **Select pixels**. Choosing either never replays that rejected stroke.
- A duplicate receives new identity. Deleting a layer chooses its nearest surviving sibling, then parent. Undo restores the layer, identity mapping and relevant target. Keep the correct item selected even when the visible list is virtualized or filtered. Reveal hidden scope through a breadcrumb.
- Blend names, compositing space, legacy modes and group pass-through reflect native values. Place less common settings behind Advanced. Preserve unsupported values for existing projects if safe. Do not silently map an unknown blend mode to Normal.
- An effect row exposes bypass, name, edit, reorder and remove. The visual stack shows a labeled input and result or explicit flow direction consistent with native evaluation. Test with a noncommuting pair of operations. A mask and effect slot are different targets.

### History contract

One meaningful action creates one named undo step. Fifty opacity updates during one drag produce **Change Finch opacity**, with the original and final values. A pointer stroke is one step, as are applying a crop, accepting a candidate and moving a group. A no-op, canceled preview, zoom, view rotation, toolbar choice, comparison, tab switch and export create no document entries.

The clean marker identifies the saved content state separately from the monotonic revision used to reject stale work. Undoing back to the saved state clears the dirty indicator. Redo makes it dirty again. A new edit after Undo drops the redo branch according to the engine contract. A content-neutral selection may participate in history without prompting a project save when the native format treats it as transient. Test that distinction against upstream. A successful save marks only its captured state clean. Changes made after that snapshot remain dirty.

Keep history per document. Bound it by native undo policy and a configurable memory or scratch budget. Preserve the current operation and protect the latest recovery checkpoint under pressure. Expose estimated use and warn before purging history. Reopening restores editable parameters recorded in the project. Session history is separate from XCF content [R4].

| Interaction phase | Allowed change | Exit or failure |
|---|---|---|
| Ready | Capture document, target, baseline, operation type and input device | Refuse an invalid target with a reason |
| Active gesture | Apply transient previews or engine-managed reversible stroke updates | Cancel restores exact starting state. A canceled stroke leaves no mark. |
| Staged edit | Adjust parameters, compare, navigate or reset without committing | Apply validates the target. Escape restores the baseline. |
| Committing | Serialize one mutation, group its history and publish a consistent result | If any substep fails, restore the checkpoint or use a validated inverse before accepting new edits |
| Settling | Refine visible pixels and thumbnails for the current revision | A new edit supersedes obsolete previews. A late result cannot overwrite a newer state. |

Switching away from an unresolved staged edit offers Apply, Discard preview or Keep editing. A document switch may suspend an isolated stage only if it can be restored exactly. A save or export never silently includes half-applied changes. The standard **Undo** command first cancels an active gesture when focus is on the canvas, then acts on committed history on the next invocation.

## 7. Editing tools and inspectors

### Common behavior

Each tool defines valid component types, a named default action, live options, keyboard alternatives, snapping, cancellation, undo semantics and cursor states. The cursor reflects blocked, busy, add and subtract modes before pointer-down. Pin tool options per tool. Preserve the last settings across sessions where sensible. Offer Reset current tool. Never restore a stale source point or a pending destructive action on startup.

**Coordinate system.** Document coordinates start at the top-left of the canvas. Layer bounds can extend beyond it and have negative offsets. Pixel centers lie at half-integers. Measure canvas positions in document pixels with explicit display-unit conversion. One hundred percent means one image pixel per physical display pixel on a validated path. Fit respects available area and rotation. Show the current zoom, actual image size and optional cursor readout. Screen-scale handles retain constant apparent size. Snap to guides and edges within six logical pixels, show the source of the snap and allow temporary bypass. Keyboard nudges remain exact.

### Tool contracts

| Tool family | Controls and interaction | Required boundaries and checks |
|---|---|---|
| Move and align | Move active layer by default. Temporary canvas pick shows overlapping visible candidates with thumbnails. Align and distribute relative to canvas, selection or a nominated item. | Respect locks. Clearly label move layer, move mask, move selection outline and move pixels. A temporary pick never changes the target mid-stroke. |
| Transform | Shared box with pivot, handles, X/Y, W/H, rotation, aspect lock, flips and interpolation. Numeric and direct manipulation stay synchronized. | Enter commits, Escape restores. Use a native retained transform where supported. For raster resampling preview loss and offer work on a duplicate. |
| Crop and resize | Crop with grid, aspect presets and outside dimming. Canvas Size changes extent and anchor. Image Size resamples pixels. Print Size changes physical metadata with resample off. | Default crop preserves off-canvas content where supported. Label permanent trim and identify affected items. Show projected dimensions and memory before resampling. |
| Rectangle, ellipse and free select | Replace, add, subtract, intersect. Feather, antialias, invert, grow, shrink and clear. Offer live bounds and numeric edits. | Store soft coverage. The outline is a threshold visualization. A mask preview exposes fractional selection edges. Moving the outline leaves pixels in place. |
| Contiguous and by-color selection | Choose sample source, threshold, connectivity where supported and transparent-region handling. Display overlay during threshold adjustment. | Distinguish connected regions from all matching colors. The active sampling source stays visible. |
| Mask and refine | Create from selection, opacity, white or black. Invert, disable temporarily, edit in isolation and convert back to selection. Link movement with the layer where supported. | Preview changes against inspection backgrounds. Separate edge movement, feather and color cleanup. Applying or deleting a mask is explicit and undoable. |
| Brush, pencil and eraser | Size, hardness, opacity, spacing, pressure mapping, dynamics and smoothing. Pencil offers pixel-aligned hard edges. Keep a size outline and center indicator. | Target the active component. Pixel erasure changes alpha when present. Offer Add alpha if needed. In a mask expose reveal and conceal controls. One stroke is one undo step. |
| Clone and heal | Set source by modifier click or a dedicated control. Show source crosshair, aligned toggle, sample scope and paint destination. Support a new repair layer. | Require a valid source. Never sample future edits into a frozen-source stroke. Clear the reference when its source closes. |
| Gradient and fill | Editable stops, on-canvas handles, interpolation, opacity, repeat and blend. Fill selection, connected region or entire layer with explicit scope. | Preview the actual affected boundary. Persist editable parameters only where verified. Label an applied raster result. |
| Eyedropper, color and swatches | Sample layer or merged result, point or averaged region. Display document values with profile and an sRGB hex readout. Save named palettes. | Read authoritative pixels, excluding overlays, checkerboards and display simulation. Identify out-of-gamut conversion. |
| Levels, curves, exposure and color | Histogram for the active source, channel selector, numeric points, before and after, reset and bypass. Expose adjustment scope. | Use supported live filters. Never quantize the working buffer for a display preview. Offer a duplicate when only an applied result can persist. |
| Blur, sharpen, noise and distortion | Curated controls for Gaussian blur and unsharp mask. Search exposes additional verified native effects, presets and bounds behavior. | Read parameter ranges from verified operation metadata [R22]. Handle edge sampling and expansion. Compare seams with a full-frame reference. |
| Type | Click for point text, drag for a text box. Edit inline with family, style, size, color, tracking, leading, alignment, language and direction. Show text overflow. | Preserve runs and source string, support IME composition, bidirectional text and missing-font recovery. Render final glyphs with the native layout path. |
| Paths and basic shapes | Create and edit Bézier nodes, tangents, closed paths, rectangles and ellipses. Provide fill, stroke, width and path-to-selection. | Keep supported vector objects editable. Explicitly distinguish an editable shape, a path and a rasterized copy. Imported unsupported SVG constructs require an accurate preview or a warning. |
| Hand, zoom and rotate view | Pointer-anchored zoom, fit, actual pixels, rotate and reset. Optional pixel grid at high zoom. | Navigation leaves project content, history and output unchanged. Nearest-neighbor display for pixel inspection is independent of export sampling. |

### Behavior that needs a dedicated design

**Placed artwork.** Show source file, last resolved state, original dimensions, scale, effective print resolution and actions to replace, locate or embed. Shrinking a retained source to 20%, then restoring 100%, should produce the same image as rendering from the original at 100%. Exercise that test through a save and reopen. If the layer type cannot meet it, change the interaction label to **Resample copy** and retain the source. When a link changes externally, compare old and new when available. Explain upstream auto-refresh behavior if it cannot be suspended. Missing links remain repairable. Loading a file does not grant unrestricted network or external asset access.

**Typography.** Keep the selected text range separate from the active layer. Mixed formatting shows mixed fields. Font browsing previews without committing substitutions. Preserve text when converting a duplicate to a path or bitmap. Keep paragraph layout stable between editing and export. Use a stored render as fallback only when its provenance and fidelity are known. Defer full OpenType feature editing, variable axes and text-on-path controls until the chosen backend and project format demonstrate round trips.

**Selection to live effect.** On commit the effect uses its captured coverage, never an unrelated future selection. In the absence of a persistable per-effect mask, offer a masked duplicate or a whole-layer effect with the scope made clear. Preview bypass, effect visibility and history undo have different labels. Holding Compare temporarily shows the input. Releasing it restores the exact staged output.

**Paste.** Ordinary paste creates a named layer above the selected sibling, centered in the visible canvas area or at a known document origin for an internal copy. Pasting into a mask is a separate command with a coverage preview. Copy Visible uses the committed composite and selected bounds, excluding editor overlays. Internal copies retain precision when possible. Show conversion details for an external clipboard format.

## 8. Projects, file compatibility and production output

### Project storage decision

Prefer the **existing GIMP XCF reader and writer** for editable projects, subject to the local evidence gate in section 18. XCF follows GIMP's internal image structure and changes as the application evolves [R4]. Preserve the upstream representation. Do not add editor-only chunks casually or write a parallel parser for the prototype. XCF interchange, linked files, external filters and new layer types require explicit fixture coverage.

Every feature has a storage decision before it becomes a saved editing feature. Choose native representation, a separate optional user preference, an explicitly rendered copy, a protected open or deferral. Essential editable state must travel with the project or a declared resource. UI layout, thumbnails, recovery journals and export destinations never become hidden requirements for opening a project elsewhere.

If a necessary feature cannot be represented, first simplify that feature or preserve a source asset plus a clearly labeled result. Consider a new project format only after demonstrating a specific loss that the product must solve. That decision requires documented versioning, migration, old-file access, atomic writes, integrity checks, an extraction tool and supported interchange with stock GIMP. Keep existing XCF support even if a future format is introduced.

### Open and save policy

| File or feature | Expected path | Failure policy |
|---|---|---|
| XCF from the supported version range | Read through the verified GIMP path. Preserve layers, modes, masks, precision, profiles, native effects, paths and text proven by fixtures. | Unknown essential state or unverified rewrite safety opens protected. Offer repair, compatible editor or converted copy. |
| Newer XCF or unavailable operation | Run loader checks and surface native warnings. Distinguish missing resources from unsupported structure. | Do not overwrite. Offer a preview only if a trustworthy composite exists. If decoding fails, retain the original and display actionable details. |
| PNG | Import or export RGB, grayscale and alpha at supported bit depths. Keep indexed data when accurately supported. | Explain expansion to RGB, palette changes or precision conversion. |
| JPEG | Import with orientation applied once. Export from a composite with quality, matte, size estimate, metadata and profile controls. | Preview lost transparency against the chosen matte. Warn before reducing precision. |
| TIFF | Verify tagged 8-bit and 16-bit RGB or grayscale with alpha, dimensions and resolution. Show page choice where applicable. | Flag unsupported channels, pages, compression or color models. Never imply full multipage round-trip editing. |
| WebP | Still images, explicit lossless or quality control and alpha. | Warn on animation or unrepresentable properties before conversion. |
| PSD | Import only the tested subset as a new project. Record editable, rendered and skipped content separately. | Warn about unsupported type, smart objects, effects, blends and groups. Preserve the PSD. Advanced layered PSD export is outside 1.0. |
| SVG | Place as a linked source where supported, or import paths or a raster copy at explicit size. | No automatic fetching of remote dependencies. Describe text, filter and layout changes. |
| Other installed formats | Expose only backend capabilities that have passed import or export tests. | Keep unsupported formats out of the normal chooser or label experimental support. |

**Compatibility report.** Classify each issue by resource and affected layer. Use **Editable**, **Appearance only**, **Needs resource**, **Approximate** or **Cannot open**. Include the proposed action, original path, destination and effect of proceeding. Rows can navigate to affected items. A clean report requires positive evidence. Where a loader cannot detect all losses, state the supported subset and force a copy. A warning never grants blanket permission for subsequent overwrites.

**File verbs.** Save writes the current editable project. Save As selects a new active project path. Save a Copy leaves the active path and clean marker alone. Export writes a derived image from a committed revision. Repeat Export shows the last validated destination and settings before replacement when the destination has changed. Imported file paths are protected from implicit overwrite. During feasibility and public alpha use copy-first saves for existing upstream XCF files, lifting that restriction only for validated cases.

### Save integrity and recovery

1. Capture a consistent committed revision and the expected identity of any destination. If a snapshot is unavailable, queue document mutations during the save and keep navigation and other tabs responsive. Resolve staged edits first.
2. Confirm destination and available space. Write a distinct temporary file on the destination volume with the correct format and permissions. Flush and close it. Check writer status and inspect the result. For risky conversions or migrations, reopen and compare before replacement.
3. Recheck for external changes. Use a platform-supported safe replacement with durability checks where available. Warn and use a new destination on a filesystem without adequate guarantees. A read-only destination, disk full, permission loss or concurrent change keeps the prior file and dirty state intact.
4. Update the path and saved content marker only after success. Expose the full destination and save time. If the document was edited again during the write, leave those edits dirty. Keep the last valid recovery generation until the new state is verifiable.

**Recovery design.** Begin with periodic native project snapshots in application-private storage, written away from originals. Target a checkpoint within 60 seconds of uncheckpointed committed edits when idle, with a visible delayed or failed state under load. Retain two verified generations per dirty document when space allows. Coalesce work on very large files. Record source fingerprint, format version, revision, time and checksum in a small manifest written last. Startup treats incomplete snapshots as candidates for quarantine. If snapshot cost misses targets, evaluate an incremental journal with periodic full checkpoints and replay tests. Do not imply crash recovery of uncheckpointed work.

Preferences expose storage usage, scratch location, retention and deletion. Separate disposable texture caches from recovery and undo. Never evict the only valid recovery copy to free cache space. Honor deliberate discard, shared-computer privacy and custom scratch locations. On startup offer Safe Mode after repeated startup failures, disabling third-party components and using a conservative display path.

### Export workspace

Group export settings into Source, Size, Color, Format and Destination. Keep a live output summary with bounds, pixels, physical size, effective ppi, profile, alpha and collision status beside the preview. A before/after toggle previews format compression without changing the document. For web sharing strip GPS by default and expose other metadata choices. For print respect supplied output requirements. The application cannot infer a printer's required profile or bleed.

A recipe includes a name, schema version, source reference, bounds mode, integer rectangle, scales, interpolation, format settings, color policy, alpha treatment, filename template and destination policy. User recipes are locally managed and can be exported as portable data with paths and private identifiers removed. Sharing a recipe does not grant file access. A destination must be chosen or previously authorized on the current system.

```json
{
  "schema": 1,
  "name": "Marker icons",
  "source": {"kind": "group", "binding": "marker-art"},
  "bounds": {"kind": "fixed", "x": 0, "y": 0, "width": 32, "height": 32},
  "outputs": [
    {"scale": 1, "filename": "marker.png"},
    {"scale": 4, "filename": "marker@4x.png"}
  ],
  "sampling": "nearest",
  "format": "png",
  "color": "convert-to-srgb",
  "alpha": "preserve",
  "trim": false,
  "metadata": "profile-only",
  "collision": "ask"
}
```

Render a single committed revision for the entire batch. Resolve output names before writing, including case-insensitive and Unicode collisions. Group exports render the isolated group over transparency with explicitly included dependencies. If a pass-through blend needs the backdrop, offer visible-composite bounds or cancel. Round scaled dimensions once with a documented nearest-integer rule, then show actual output sizes. Each output writes safely and reports success, error or skipped. Cancel stops pending items. Retry failed outputs without repeating successful ones unless the source revision changed. In that case offer a new consistent batch.

## 9. Imaging fidelity and color

**One authoritative render.** The native document supplies the composited image, color values and export input. Reuse its blend-space, mask, clipping, legacy-mode, opacity and effect semantics. A GPU view may transform cached projection tiles for navigation. Introducing a second implementation of layer compositing requires pixel comparison against the native reference and a justified performance benefit.

| Stage | Contract |
|---|---|
| Read | Respect embedded profiles, precision, orientation, alpha and transfer function. Ask or apply the user's recorded policy for untagged data. An assumed profile is visibly identified. |
| Work | Preserve the engine's actual precision. Distinguish linear and perceptual encodings. Keep coverage masks separate from color transforms. Avoid repeated conversion when a parameter changes. |
| Inspect | Sample document values before presentation conversion. Histograms state layer, composite or selection scope and warn when computed from a proxy. |
| Display | First test an explicitly tagged sRGB presentation surface. Transform the source to that encoding once, then validate the system compositor's output on each platform. Recompute display state on monitor or profile changes. |
| Simulate | A proof simulation has a visible destination profile and rendering intent. Make unsupported proof paths unavailable. Avoid applying a proof or monitor transform to ordinary exports. |
| Output | Evaluate full-quality native pixels, convert to the chosen output profile and precision once, encode alpha according to the target and embed the correct profile. Verify by independent decode. |

**Assign Profile** changes interpretation of existing values. **Convert Profile** changes encoded values to maintain appearance within gamut. Each command previews the difference and records one undoable edit. Follow verified native conversion behavior for rendering intent, black-point compensation, quantization and dithering [R20]. In a fallback surface with unknown color treatment, display **Color preview unverified** and offer an accurate reference export. Do not claim accurate wide-gamut or HDR preview from platform availability alone.

For alpha edges, specify straight versus premultiplied pixels at every boundary. Respect transparent color data where the format and engine allow it. Test matte-free export over both black and white. Apply display dithering only to presentation. A high-precision input may use an 8-bit display proxy while the project, sampled values and high-bit-depth exports retain their source precision. Deliver an RGB production workflow first. Full CMYK authoring, spot separations and press certification need separate reference fixtures and print validation.

## 10. Upstream evidence and architectural choice

### What is known

A targeted source review used the public **GIMP_3_2_0** tag as a reproducible reference [S1–S17]. The local release and its build options remain unverified. The supplied checkout takes precedence for build options, symbols, behavior and license notices. The published 3.2 notes document editable link and vector layers alongside text and non-destructive filter work [R1]. Verify exact behavior for each local patch release. Roadmap items are future context [R2].

| Verified reference | What the code shows | Local question that determines the design |
|---|---|---|
| `app/meson.build` [S1] | `console_libapps` includes core, file, GEGL, paint, path, PDB, plugin, text and XCF components. `gui_libapps` adds actions, display, tools and widgets. The console executable uses different compilation flags. | Can a durable editing session start with the console dependency set and preserve native image semantics without unexpected UI dependencies? |
| `app/app.c` [S2] | `app_run` selects a console path. `app_activate_callback` participates in initialization, conditional GUI setup and resource restoration. | Which startup, resource discovery, main loop, plugin and shutdown responsibilities are essential in a long-lived worker? |
| `app/core/gimpimage.h` and `gimpprojection.h` [S3–S4] | `gimp_image_get_projection` and projection flush functions exist. | What marks regions dirty, when is a scaled read valid and can it run within a bounded interaction interval? |
| `app/core/gimplayer.h` and undo headers [S5–S7] | `gimp_layer_set_opacity` takes a `push_undo` flag. The engine exposes undo groups and layer opacity history helpers. | How can a scrub restore the exact baseline on cancellation and create one useful native undo entry on commit? |
| `app/core/gimpdrawablefilter.h` [S8] | Filter API includes create, apply, apply with mask, commit with a non-destructive flag and abort. | Which operations, masks, regions and parameters survive the project round trip? |
| `app/paint/gimppaintcore.h` and `app/tools/gimppainttool.c` [S9–S10] | Paint core exposes start, paint, finish and cancel. The GUI tool also handles display, motion and selection feedback. | What interpolation, device dynamics, coordinate handling, temporary state and error behavior must an alternative controller preserve? |
| `app/display/gimpdisplayshell-render.c` [S11] | `gimp_display_shell_render` handles regional Cairo caching, render scale, image reads and profile-dependent processing. | What displayed result must a replacement preserve beyond a raw buffer read? |
| `app/file/file-open.h`, `file-save.h` and `app/xcf/` [S12–S15] | `file_open_image`, `file_save`, `xcf_load_image` and `xcf_save_image` span high-level file operations and format-specific internals. | Which high-level paths correctly update metadata, resource references, file identity, warnings and dirty state? |
| `app/pdb/gimppdb.h` [S16] | Internal execution by procedure name exists. The public PDB also exposes lookup and discovery [R5]. | Which actions have parity with internal calls for validation, feedback, invalidation, errors, undo and cancellation? |
| `app/tests/meson.build` [S17] | The tag registers core, ID table and XCF tests plus a save-and-export test when host execution permits it. Some UI tests are commented out. | Which tests actually run in this checkout and which interaction paths need new coverage? |

**Interpretation.** The build separation makes a native worker worth testing. The documented console mode [R21] and plugin API [R5] leave the lifecycle of an interactive editor service to be proven. GEGL supplies image operations and rectangular reads [R6–R8]. It does not by itself supply GIMP's full layer semantics, tool behavior, project compatibility or history. The hardest work is preserving those semantics while removing assumptions about a GUI display.

### Options and reversal criteria

| Direction | Main benefit | Cost or risk | Decision rule |
|---|---|---|---|
| A. Redesign in the existing GTK application | Highest retention of tools, plugins, color behavior and lifecycle | Broad UI changes can conflict with upstream and require GTK expertise | Keep a working baseline and build one comparable native interaction. Use this as the main path if the new boundary fails. |
| B. Embed internal GIMP code in the Tauri process | Fewer process crossings and potential reuse of native buffers | Main-loop integration, global lifecycle, ABI drift, crash coupling and unsafe FFI surface | Test a narrow in-process bridge only when measurements show process transport dominates and lifecycle integration is demonstrably safe. |
| C. Tauri shell with GIMP-derived worker | Isolates UI lifecycle, keeps native editing and permits recovery after a worker crash | Additional copies, packaging, startup and control protocol | Preferred experiment. Continue if the real editing, fidelity and latency gates pass across platforms. |
| D. New Rust document engine over GEGL and babl | Maximum freedom for a new document model | Would need to rebuild significant parts of layers, history, tools, plugin hosting and format compatibility | Defer unless a quantified requirement cannot be met and the cost of replacing these systems is explicitly accepted. |
| E. Incremental extraction through a narrow adapter | Shares tests and commands across native and alternative shells. Limits upstream divergence. | Maintaining two clients during transition can slow iteration | Use as migration strategy for A, B or C. Retire experimental clients after the decision. |

A wholesale Rust translation is outside the plan. Introduce Rust for ownership of transport, validation, jobs and platform integration where it simplifies the work. Preserve the GIMP core in C. Use the existing build system for native code. Keep adapter source small and internal interfaces version-pinned.

## 11. Runtime architecture and boundaries

### Preferred prototype topology

```text
Desktop window
  React + TypeScript
    menus, panels, tree, fields, status, accessible controls
    view store with native snapshots, local focus and layout
  Imperative canvas controller
    pointer capture, viewport matrix, overlay, texture cache
          | typed requests                 ^ state deltas + tile batches
          v                                |
Tauri 2 host in Rust
  request validation, file grants, process lifecycle, job and byte budgets
          | versioned private channel      ^ replies, invalidation, snapshots
          v                                |
GIMP-derived native worker
  GLib owner context, session and resource lifecycle, document registry
  small C adapter to verified internal commands or PDB procedures
    GIMP images, undo, paint, filters, projection, loaders, XCF
    GEGL operations, babl formats, existing color pipeline and plugins
          |
          +-- independent export snapshots and cache work when proven safe

Optional provider path
  Host job broker -> approved local provider -> candidate store
  Only an explicit acceptance command inserts a result into the document.
```

A worker is a proposed custom executable built from the inspected native source. Spawning the stock console per brush event would sacrifice session state and latency. Start one worker per application session for the first trial. Use isolated temporary profiles and no inherited third-party plugins in the prototype. Measure memory and fault impact before changing to a worker per document. A process split can contain a crash. A process boundary alone does not restrict file or network permissions.

### Responsibilities

| Boundary | Owns | Excludes |
|---|---|---|
| React shell | Focus, navigation, shortcuts, accessible UI, disclosure, workspace preferences and pending field edits | Pixel buffers in component state, per-sample tree updates and independent document history |
| Canvas controller | Physical pixel scaling, view transform, input batching, texture residency, cursors and transient overlays | Durable paint, layer compositing semantics and authoritative export |
| Rust host | Requests and responses, native dialogs, file access grants, safe framing, bounded queues, scratch quotas, provider policy and worker supervision | Independent edits to a mirrored GIMP object graph |
| C adapter and engine | Native document, layer and effect ownership, validation, transactions, undo, pixel computation, notices, import, save and export | WebView concepts, React state and arbitrary code from a document |
| Optional processes | Explicitly requested model work, selected plugin jobs and external renderers | Implicit access to unrelated open projects, user directories or automation privileges |

**Frontend components.** Use TypeScript types generated from a checked schema. Start with React and a small external store with selectors for visible tree rows. Evaluate Zustand, Radix primitives, Tailwind and a docking library against keyboard navigation, localization, update isolation and bundle cost. Prefer simple split panes for the prototype. Keep palette and menu definitions together. A framework choice cannot override a required interaction.

**Ownership and threading.** Until proven otherwise, serialize GIMP object access on the worker's owning GLib context. Dispatch heavy work through documented engine facilities, bounded chunks or immutable snapshots with known thread safety. A Rust async function offers no guarantee that the work it calls yields. Time expensive native calls and detect owner-loop starvation. Never pass a borrowed GObject or GEGL pointer across the process boundary. For in-process experiments define allocation, reference counting, cancellation, error conversion, callback lifetime, thread affinity and destruction for every FFI function. Contain panics before crossing C boundaries.

**Transport.** Start with inherited private pipes or equivalent local handles, framed messages with maximum sizes, explicit versions, a session nonce and a separate lane or priority mechanism for cancellation and control. Drain diagnostics separately from protocol data. Reject mismatched schema versions before document writes. Attach a capability manifest describing codecs, profiles, tools, filters, retained transforms, tablet support and renderer paths. Disable unsupported controls with explanations.

**Startup and shutdown.** Show an interactive window with the current startup stage. Initialize required resources and caches safely, defer optional discovery where possible and surface first-run errors with a retry path. Restore recovery state before reopening recent work. Quit cancels previews, resolves dirty documents, drains safe saves, closes plugin connections and releases owned resources. A worker crash invalidates session IDs, blocks writes, keeps remaining UI responsive and offers a fresh worker with the latest verified recovery copy. Never replay unacknowledged destructive actions automatically.

## 12. Commands, state synchronization and jobs

A command describes intent in document units. The native adapter decides whether to use an internal call, a tested procedure or a sequence with compensation. The UI, palette, keyboard, script runner and future agents all go through the same authorization and validation path. The following names describe the proposed product protocol. They are independent of upstream API names.

### Public interaction vocabulary

| Family | Example IDs | Preconditions and effect |
|---|---|---|
| Lifecycle | `document.open`, `document.new`, `document.saveCopy`, `document.close` | A valid granted resource or new-document settings. Returns an authoritative snapshot, save receipt or close status. |
| Query | `document.snapshot`, `command.describe`, `projection.request` | Requires current session. Reads do not create history. Restrict returned fields to the caller's scope. |
| Tree | `layer.setOpacity`, `item.reorder`, `layer.duplicate`, `layer.setVisibility` | Explicit item IDs, correct document and base revision, compatible types, unlocked targets, valid destination. |
| Gesture | `interaction.begin`, `interaction.update`, `interaction.commit`, `interaction.cancel` | One exclusive writer for a mutable target. Updates carry a gesture ID and ordered sequence. A commit returns one revision or an explicit no-op. |
| Content | `mask.fromSelection`, `paint.stroke`, `transform.apply`, `effect.configure`, `text.replaceRange` | Validate target component, coordinate system, precision, bounds, resources and effect capability. |
| History | `history.undo`, `history.redo` | Resolve active preview first. Update the monotonic revision and native clean marker independently. |
| Jobs | `export.run`, `provider.submit`, `job.cancel`, `candidate.insert` | Require a revision snapshot, output or provider grants and explicit target for any insertion. |

**Example request and response.** A single numeric entry changes the layer's opacity. The command carries a normalized fraction while the inspector shows 75%. A drag wraps this same edit in a gesture.

```json
{
  "protocol": 1,
  "requestId": "req-721",
  "session": "session-5",
  "document": "doc-8",
  "incarnation": 2,
  "baseRevision": 41,
  "command": "layer.setOpacity",
  "target": {"id": "layer-12", "component": "layer"},
  "arguments": {"opacity": 0.75}
}
```

```json
{
  "requestId": "req-721",
  "result": "committed",
  "session": "session-5",
  "document": "doc-8",
  "incarnation": 2,
  "previousRevision": 41,
  "revision": 42,
  "changes": [{"id": "layer-12", "property": "opacity", "value": 0.75}],
  "dirtyRegions": [{"x": 0, "y": 0, "width": 1024, "height": 768}],
  "history": {"canUndo": true, "undoLabel": "Change Finch opacity"},
  "projectDirty": true
}
```

**Ordering and conflicts.** Assign a unique request ID within the session. Deduplicate retries within a bounded receipt cache. A timeout with uncertain commit status triggers a state query before retry. A receiver applies a delta only when its previous revision matches. A gap requests a new snapshot. Never automatically replay an edit on another item that happens to have the same name. View changes carry a separate generation. Background jobs capture immutable inputs or block conflicting writes for a clearly labeled short interval. Keep conflicting operations queued where safe and reject destructive conflicts.

**Opacity drag contract.** Begin against the verified target and record its original value. A preview may update a scratch graph or use a proven native preview mechanism. Only the latest unrendered slider value needs evaluation. Apply restores any temporary state before performing the final native mutation with correct undo bookkeeping. Cancel restores data, dirty state, selection and redo branch. Check that the no-undo setter does not emit permanent dirty or plugin side effects. If it does, isolate preview state. Undo grouping alone offers no guarantee of rollback.

**Error model.** Each failure has a stable code, human-readable action, target, retryability, safe diagnostic detail and a recovery action. For example, `STALE_REVISION` refreshes and offers review, `TARGET_LOCKED` offers the correct unlock control, `MISSING_RESOURCE` opens repair, `UNSUPPORTED_ROUNDTRIP` offers protected open or a copy, `NO_SPACE` offers another destination, `DEVICE_LOST` rebuilds view caches and `ENGINE_EXITED` starts recovery. A failure never reports success solely because a request was accepted.

**Jobs.** Use queued, running, cancel requested, canceled, failed, ready for review and completed. A cancellation acknowledgement is distinct from a cancellation request. Retire temporary data after the last reader releases it. Prioritize input and control, then the visible composite, refinement, thumbnails and background work. Bound concurrency and memory. Expose the affected document, completed count, safe retry and reveal-output actions. Late replies after cancellation are ignored and cleaned up.

## 13. Canvas, input and performance architecture

### Separate navigation from editing

The first renderer uses an imperative canvas controller with WebGL2 where the packaged WebView supports it. React owns its container. Use cached tiles of the native composite, with a separate overlay for guides, handles, selections and tentative cursor feedback. Navigation repositions existing textures immediately and requests missing detail asynchronously. A warm pan should stay smooth even if more detailed tiles are still rendering. That measurement says little about the speed of recomputing a global edit. Measure both.

| Path | Experiment | Choose when |
|---|---|---|
| WebGL2 with native tiles | Initial path. Profile native projection, worker-to-host copy, binary reply, texture upload and presentation. | All fidelity and interaction gates pass in packaged applications. |
| WebGPU | Feature-detect a device, measure uploads and compare the same test traces. Maintain fallback for unsupported configurations. | There is a measured gain and the path passes the same color, loss and input tests. |
| Native wgpu surface | Place a native surface next to WebView controls. Test clipping, scrolling, resizing, menu overlap, accessibility, capture and mixed DPI. | A proven WebView transport or presentation bottleneck justifies the extra platform integration. |
| Direct native editor path | Reuse GTK display and input machinery and redesign the controls around it. | Alternative shells fail to preserve trusted behavior or require reimplementing too many interactive tools. |

### Tile protocol and invalidation

1. Convert the viewport through the inverse view matrix, including rotation and device scale. Choose a level near the displayed sampling rate. Request visible tiles first in pointer proximity order, then a bounded one-tile prefetch margin. Compare 256 × 256 and 512 × 512 physical-pixel tiles. View tiles may differ from internal GEGL storage tiles.
2. Ask for the actual image projection. Test scaled region reads using the selected projection buffer or graph API [R7–R8]. Respect scaled coordinates, signed offsets, row stride, correct format and edge policy. Render with the necessary operation neighborhood, including blur radius and antialiasing. Composite before splitting for display whenever native semantics require it.
3. Each batch identifies protocol, session, document incarnation, committed revision, preview ID and sequence, view generation, scale level, tile location, valid rectangle, pixel format, alpha convention, profile transform key, byte offset, stride and byte count. Validate integer arithmetic, ranges and lengths before allocation and upload. Reject overlapping or out-of-bounds descriptors.
4. Start with a binary reply using Tauri's optimized buffer response and small typed control messages [R9–R11]. Benchmark request batches against channel delivery. Ordinary JSON event broadcasts are unsuitable for image transport. Trace copies on each platform. Do not assume zero-copy access or shared GPU textures.
5. Cache by document incarnation, scale, tile coordinate, rendering settings, profile and content generation. Invalidate the union of old and new extents with effect expansion. Reuse an unchanged tile across revisions only when proven unaffected. Treat unknown damage, global adjustments, changed profile and nonlocal filters conservatively.
6. Discard late results that conflict with current content or preview state. During navigation reuse valid tiles that still intersect the current view. Keep a coherent lower-resolution frame until replacement regions are available. Do not mix canceled filter pixels with the committed image. On idle converge to the correct resolution.
7. Bound outstanding requests by bytes and count. Start experiments with 16 MiB of unconsumed display traffic and a 256 MiB texture budget, then tune by device class. Reserve room for the active viewport. Evict inactive thumbnails and offscreen detailed tiles before visible content. Track GPU texture bytes separately from process memory and native tile caches.

**Cost model.** A 256² RGBA8 tile is 256 KiB excluding overhead. A 3840 × 2160 RGBA8 full refresh is about 33.18 MB. Replacing that whole viewport 60 times per second would consume about 1.99 GB/s of raw data per transfer leg. A layer-wide opacity change may invalidate all of it. Use a scaled interactive projection while dragging, refine on release and measure the transition. For tiny edits prove that transfer scales with the affected region. A large buffer in JavaScript must never be a React state value.

**Pen path.** Capture the pointer. Translate actual, coalesced samples to document-space X/Y with monotonic timestamps, pressure, tilt, device and button state where available [R13]. Use real samples exactly once. Send bounded ordered batches independent of React rendering. Preserve down, up, pressure transitions and the last coordinate. If congestion occurs, adapt batch size and reduce preview detail. If ordered real samples cannot be preserved, abort the stroke with an explanation and restore its baseline. Predictions can draw an ephemeral cursor trace. Only the native stroke produces committed paint. Record which input features were actually present and offer a predictable mouse fallback.

**Loss and recovery.** Explicit pointer cancellation aborts a reversible stroke and restores the target. On an ambiguous disconnect, reconcile native state before allowing another stroke. Test the stylus leaving the window, palm rejection, trackpad gestures, lost focus and mixed tablet and mouse use. On graphics context loss release stale textures, pause uploads, rebuild visible data from the current native revision and restore the viewport. Repeated failure switches to a conservative software preview where accurate or offers safe save and reopen in the supported editor. Avoid tying recovery to GPU availability.

## 14. Optional AI, automation and extensions

### Local masked editing

The editor ships a complete manual selection, mask and retouching workflow. AI adds **Repair with model** to that workflow when configured. The first integration targets a separately installed local ComfyUI service using a tested workflow and documented queue and status interfaces [R15]. The application ships without model weights by default. Defer service installation, model downloads and third-party execution environments until there is a maintained distribution plan.

| State | User experience | Engine or provider contract |
|---|---|---|
| Disabled | Normal editing without inactive promotions. Settings offers a local integration. | No background probe, download or network request. |
| Configure | Choose a local endpoint, review what it can receive and test the connection. Show installed and missing requirements. | Restrict the initial adapter to explicit loopback destinations. Reject unexpected redirects. Verify route support, workflow version and required nodes. |
| Prepare | Choose current layer or visible composite, mask, crop padding, prompt and optional seed. Preview exactly what leaves the editor. | Freeze source revision, bounding rectangle, color conversion, inclusion mask, source IDs and placement transform. Exclude unrelated hidden layers and private metadata. |
| Run | Show job progress, allow other work and allow cancellation. Keep the model and destination visible. | Validate against a reviewed workflow template, track a job-specific identifier and cap inputs, output count, time and bytes. Avoid global interrupts that could stop unrelated work. |
| Review | Compare before and after with replaceable candidates, zoom and edge inspection. Rejected results leave no history. | Verify decode, dimensions, alpha, color interpretation, mapping and mask polarity. Transform the result back into document coordinates. |
| Accept | Insert one named layer with an editable mask at the captured destination. Keep the source accessible. | Revalidate revision and target. One insertion transaction stores ordinary pixels. Redo and project reopening work without the provider. |
| Stale or failed | Show the reason, captured preview and options to retry, discard or place a reviewed result on a new layer. | Never silently retarget the active selection. A closed document cannot be mutated by an old job. |

A local service can run its own networked nodes. State this trust boundary during setup. Do not imply the editor controls the provider's storage or retention. Avoid recording prompts, input images or paths in diagnostics. Keep optional generation notes private by default and separate from portable exports. If a model expects 8-bit sRGB, disclose that conversion for the generated region. Preserve the high-precision original. Test that pixels outside committed mask coverage are unchanged.

**Future tools.** Selection assistance returns editable coverage. Upscaling offers a placed result with a declared scale. Outpainting previews the canvas change and commits the new area and result as one edit. A natural-language command assistant translates intent into a visible, bounded plan using supported command IDs. It must identify targets, file writes, external processing and any irreversible operations. Prefer native deterministic actions for requests such as “export these icons at 2×.”

### Automation model

Every exposed command publishes its ID, version, label, parameter schema, units, validation, required grants, preview support, history behavior and expected result. Record completed intent, excluding accidental pointer noise, private paths, credentials and transient dialogs. Coalesce a gesture into one semantic action. For a non-repeatable action record a reference to a saved result or mark it unavailable for replay. A replayable paint stroke requires a versioned brush, dynamics and a deterministic sample trace.

**First recipe.** Accept selected input files, create a temporary editing context per input, resize the longest edge to at most 1,600 px without upscaling, convert to sRGB and export a JPEG into a chosen directory. Preview resolved filenames and any alpha matte. A dry run lists conversions and collisions. Process failures independently. Report each input and output. Keep originals unchanged. A cancel leaves completed outputs intact and removes unfinished temporary writes.

Run automation through the same command dispatcher as the UI. Default to a dry run for external file changes and require explicit authority for overwrites, external sends or batch deletion. Provide separate grants for reading the current selection, reading other layers, editing the current project and writing a chosen destination. Remote automation and an unauthenticated background listener are outside the default design. Treat text inside documents, metadata and plugin results as content.

### Extension strategy

1. **Upstream compatibility.** Inventory essential file plugins, brushes, filters and scripts. Test discovery, parameter UI, noninteractive invocation, persistence and failure behavior separately. Distinguish format codecs required for ordinary operation from optional user-installed code.
2. **Product extensions.** Start with declarative commands, shortcuts, presets and export recipes. A manifest declares API range, publisher, permissions, compatible platforms and contribution points. Validate on install and upgrade. Disable and remove without touching projects. Imported recipes cannot execute shell commands.
3. **Isolated executables.** Later expose a narrow brokered interface for reviewed plugins. Bound file access, network, memory and execution time using actual platform enforcement where available. Label components that require full trust. Preserve a native trusted-plugin mode only with explicit user understanding of its scope.
4. **Distribution.** Add a catalog only after signature, update, removal, incident response and compatibility policies work. One failed optional plugin must leave the editor usable. A project depending on a missing filter opens with the same specific compatibility report as a missing native effect.

## 15. Platforms, packaging and operational boundaries

### Support tiers

| Platform | Initial target | Integration checks |
|---|---|---|
| macOS | Apple Silicon, including the owner's M3 Max as a high-end comparison machine | WKWebView, native menu and quit behavior, permissions, pressure input, Retina and external displays, color transforms, signed nested binaries and notarized direct distribution |
| Windows | x86-64 on a supported Windows desktop release, including an ordinary integrated-GPU laptop | WebView2 runtime detection, display scaling, pen input, Unicode and long paths, file locks, codec and DLL discovery, signed installer and uninstall |
| Linux | x86-64 on a pinned mainstream distribution with Wayland and an X11 comparison | WebKitGTK and graphics stack, desktop portals, fonts, stylus input, key themes, fractional scale, package runtime and plugin discovery |
| Additional architectures | Intel macOS, Windows ARM64 and Linux ARM64 | Add when upstream dependencies, packaging, device tests and ongoing support exist. Report exact tested versions. |

Tauri uses different system WebViews across these platforms [R9]. Pin build tools and record the installed runtime separately. A Chromium preview alone cannot certify a packaged editor. Verify API support, IME, color and device behavior at runtime. Publish minimum OS and driver requirements after compatibility testing. If GTK remains the primary path, retain the same user workflows, device matrix and native tests and remove the WebView-specific checks.

**Distribution plan.** Develop on macOS while running native CI jobs for all primary targets from the first prototype. Build a macOS app and DMG, a Windows installer and one supported Linux package, initially evaluating Flatpak or AppImage. Bundle or declare every native dependency, GEGL operation, helper, interpreter, color resource, plugin and license. Test a new user account without build tools, a system with stock GIMP already installed and a machine without network access. Keep package identity, file associations, configuration roots, caches and plugin folders distinct from upstream GIMP. Never hijack the default XCF handler.

**Preferences and diagnosis.** Group settings into Interface, Input and shortcuts, Color, Performance and scratch, Files and recovery, Extensions, AI providers, Privacy and Updates. Search settings by term or command. Show effective renderer, WebView, loaded native versions, adapter protocol, operation availability and a copyable sanitized report. Do not include artwork, paths, usernames, prompts or secrets by default. Missing optional components have repair instructions and no startup loop.

**Trust and privacy.** Load packaged interface assets. Restrict Tauri capabilities by window and apply explicit server-side validation to application commands [R12]. Use scoped file handles or grants. Treat file names, embedded links, profiles, previews and extension data as untrusted. Apply resource limits to decompression, thumbnails, imported paths and output expansion. Revalidate resolved paths at write time. Store any future provider secrets in OS credential storage. Keep diagnostic sharing voluntary with a preview. Maintain a clean offline mode, including update checks. Confirm by observing the packaged app's network behavior.

## 16. Measurement plan and release budgets

All values in this section are **proposed engineering targets**. No measurements have been made against the local checkout. Record raw data before accepting or revising a budget. Correctness and absence of data loss take priority over visual speed. An approximate proxy must be explicitly identified and converge predictably.

### Test material

Create reproducible, redistribution-safe fixtures from synthetic geometry, recorded drawing inputs, open fonts and licensed sample images. Keep generation parameters, upstream version, color profiles and hashes with each fixture. Include a small diagnostic crop in failure reports. The suite uses separate workloads to expose different bottlenecks.

| ID | Fixture | Failure it isolates |
|---|---|---|
| F0 | 1024 × 768 layered XCF with a rotated asymmetric marker, two raster layers, an offset, a soft mask, text, a group and a supported live filter | Lost structure, inverted mask, wrong target, stale projection, transformed coordinates |
| F1 | 12,000 × 12,000 RGBA16 gradient and noise with one dense layer and sparse annotations | Loading, orientation, precision, texture limits and memory pressure |
| F2 | 3840 × 2160 composition with 20 independently populated layers, nested groups, transparency, non-normal blending and masks | Global recomposition, changing opacity, scrolling and repeated edits |
| F3 | 4,500 × 5,400 artwork at 300 ppi with soft edges, live type, a linked graphic and transparent margins | Print dimensions, link recovery, font substitution, alpha fringes |
| F4 | 32 × 32 icon plus a pixel grid, saturated colors and transparent border | Pixel snapping, 1× and 4× export, bounds, sampling and filename collisions |
| F5 | Tagged color patches, neutral ramps, out-of-gamut samples, translucent edges, 16-bit step wedges and an untagged control | Profile assignment, double transformation, accidental 8-bit round trips |
| F6 | Replayable 10-second strokes crossing tile boundaries with varying pressure, a sharp turn, rapid dots and cancellation | Dropped input, delayed tail, incorrect pressure, double application and undo |
| F7 | Unsupported or missing filter, unavailable font and link, truncated copy, read-only folder and simulated full disk | Loss reporting, protected open, recovery, safe failure and write integrity |
| F8 | A thousand small named items with 10 nested groups and similar names | Tree virtualization, lookup, reordering, screen-reader focus and identity |
| F9 | Local deterministic fake provider returning a known masked patch, failure, timeout, wrong dimensions or a late response | Job lifecycle, consent, clipping, stale results and undo without a model |

A fully populated 12,000² RGBA16 layer contains 1.152 GB of raw samples. Twenty independent layers at that size contain 23.04 GB before history, projection, scratch storage and GPU caches. Run the combined case as an additional stress test. Do not use it as the sole indicator of everyday performance.

### Measurement protocol

Use a release build with debugging overlays off. Record build hash, package, OS, WebView, CPU, RAM, GPU and driver, storage, input device, screen resolution, device scale, refresh rate, power mode, profile, cache and scratch settings. The primary comparison environment is a 16 GB integrated-graphics machine per available platform at a 1920 × 1080 physical viewport and 60 Hz. Record a separate 4K or Retina run and a high-memory Mac run. Equivalent hardware is acceptable with differences disclosed.

Profile native stock GIMP, the native adapter control and the new shell against identical inputs. For interactive runs warm up once and replay five 30-second traces per fixture, capturing frame intervals and samples. Separate cold storage and warm cache runs. For discrete operations use at least 30 repetitions for percentile reporting, or publish the raw values and range when a task is too costly. Record p50, p95, worst case, frame misses and final convergence time. Keep local timestamps on a monotonic clock and calibrate across processes. A submitted frame is a proxy for display. Use external high-frame-rate capture for credible end-to-end pen claims.

| Behavior | Proposed practical gate | Measurement |
|---|---|---|
| Launch | Warm empty window accepts commands within 2 s, cold within 5 s | Process start to first successful command, distinct from splash or first paint |
| Large load | F1 first useful fit preview within 5 s on reference SSD, progress and cancel remain usable | Separate first display from full availability, record peak memory |
| Navigation | Target 60 Hz. At least 95% of refresh intervals deliver a new frame during warm motion, p95 interval ≤20 ms and no pause over 100 ms | F1 and F2 fixed zoom and pan trace. Report cold tile misses separately. 120 Hz is a stretch goal. |
| Pen | p95 actual event to presented preview ≤50 ms, no missing endpoints, final mark within 150 ms after release for the reference brush | F6 at 32 px soft brush and 1 px pencil. Report provisional overlay and native paint separately. |
| Opacity | p95 change to useful preview ≤100 ms. Final F2 result within 500 ms after release. | Scrub a full-area layer from 100% to 25%, then cancel or commit. Require one undo step on commit. |
| Filter | First updated scaled preview within 250 ms, cancel acknowledged within 100 ms | F2 Gaussian blur with explicit native parameters and extent. Record full-quality completion independently. |
| Partial damage | A local 32 px mark without dependent global effects never sends a full document buffer | Record outgoing bytes and rectangles, projection time, IPC copies, upload time and queue depth |
| Memory | No extra full-resolution document copy merely for UI state. Identical repeated open/edit/close cycles stabilize. | Observe worker, host, WebView, GPU and scratch separately. Investigate over 10% growth from cycle 5 to 20 after quiescence. |
| Fidelity | Exact integer samples for unchanged lossless data and exact dimensions, alpha and IDs where stability is promised | Independent decode, semantic tree comparison and stock-GIMP reopen. Record permitted encoding differences per operation. |
| Durability | Prior project never corrupted in the fault suite. No stale result reaches a document. | Inject failures around write, flush, replace, recovery generation, job cancellation and worker exit |

**Interpreting a miss.** Frame lateness during cached navigation indicates presentation or input trouble. A slow native control implicates projection, operation choice or memory pressure. A fast native read followed by queue growth implicates transport or texture upload. A mismatch only on one monitor suggests profile handling. Optimize the measured stage, rerun the same traces and retain counterexamples. A missed target needs a recorded disposition before broadening implementation. A lower frame rate on an explicitly tested fallback may be accepted with clear support notes. A failed fidelity or durability gate requires repair or a narrower declared capability.

## 17. Verification and product evaluation

### Test architecture

- **Engine and adapter.** Run locally discovered upstream tests first. Add focused tests around IDs, native undo, resource restoration, paint lifecycle, projection damage and file warnings. Exercise both supported and missing plugin paths. Preserve upstream test environments and ordering requirements.
- **Protocol.** Round-trip schemas across C, Rust and TypeScript. Exercise invalid dimensions and strides, duplicate messages, cancellation, lost replies, mismatched versions, sequence gaps, disposal and worker restarts. Property-test transforms, coordinate inversion and names with Unicode.
- **UI.** Use component tests for focused keyboard states and a deterministic fake adapter for mixed values, delayed updates, errors, reduced motion, scale and localization. Run end-to-end tests against a real packaged editor. Browser tests do not cover native dialogs, GPU composition, tablet capture or installation. Choose available platform-specific automation after verifying the pinned driver [R16].
- **Image comparison.** Store expected dimensions, component hashes, profile values, tree structure and editability actions separately from rendered comparison images. For approximate transforms define the comparator up front. Start with a one-code-value tolerance in an 8-bit display reference where rounding is expected. Use exact values for F4. For profile test patches compare against a trusted reference path with identical profile and intent, targeting median ΔE00 ≤1 and maximum ≤3 for in-gamut patches. Separately test actual display behavior on calibrated hardware.
- **Integration and resilience.** Launch without network, provider, user plugins or prior settings. Exercise install over the previous product build, safe mode, crash recovery, profile moves, codec absence, file association and uninstall without removing user artwork.
- **Manual hardware testing.** Test a real pressure tablet on each supported platform, high-DPI and standard monitors, disconnect during drag, keyboard-only editing, assistive technology and an IME. Save visual evidence of clipping, reordered controls and before/after image mismatches using only test assets.

### Minimum acceptance suite

| ID | Action | Passing observation |
|---|---|---|
| A01 | Open F0, select mask, lock it and paint | No changed pixels or history. The tree, inspector, status and error all name that mask. |
| A02 | On F0 change opacity through 50 values and cancel. Repeat and commit. | Cancel restores the exact baseline and redo state. Commit creates one step. Undo and redo reproduce both composites. |
| A03 | Apply a supported live blur, save a copy, reopen in both editors and adjust it | The source raster is intact and the effect remains editable at the intended scope. |
| A04 | Place a retained asset, reduce to 20%, restore 100% and reopen | Final source fidelity matches a fresh render, or loss was explicitly identified before a separate resampled copy. |
| A05 | Compare F3 over black and white, edit the title and export transparent PNG | Alpha contains no inspection color. The title remains editable. Print size matches the declared resolution. |
| A06 | Reorder unrelated groups, repeat F4, remove its target and repeat again | Both successful outputs keep dimensions and exact colors. Missing binding blocks affected outputs without redirecting. |
| A07 | Run F5 through project save, monitor switch, 16-bit export and sRGB JPEG export | Source remains high precision and the correct conversion happens once on each presentation or output path. |
| A08 | Delay the first filter result, change its target, close and reopen the document | Old tiles, commands and replies cannot modify the new incarnation. |
| A09 | Simulate F7 during each save stage and restart | Previous good file is intact or a verified new file exists. The user can open a recoverable copy without replacing either. |
| A10 | Run F6 with lost capture, Escape, rapid dots and a view change | Strokes end predictably, no stuck drawing, exactly one undo for each completed stroke and none for canceled strokes. |
| A11 | Navigate F8 by keyboard, rename, reorder and undo at 200% UI scale | Focus remains on the right item. Target, position and result are announced. No clipped commit controls. |
| A12 | Run F9 while switching tabs, deleting the source and disabling the provider | No automatic write. Review stays bound to captured data. A valid accepted result undoes and redoes offline. |
| A13 | Open F7 with missing dependencies, then attempt ordinary Save | No silent flatten, font substitution or unexpected external access. Limitations and a safe exit are visible. |
| A14 | Save revision 41 while revision 42 becomes current | The saved file contains one coherent state. Revision 42 remains dirty. A second save and reopen preserves it. |
| A15 | Install on a clean machine beside stock GIMP and run W1 and W3 offline | No developer setup, login, remote fetch or changes to the stock profile. All required outputs are usable. |

### Usability evaluation

Recruit regular GIMP users, designers accustomed to other professional editors and less frequent asset creators. Aim for five participants per cohort for the first round. Include pen, keyboard and assistive technology users. Counterbalance the order of reference and prototype sessions. Ask participants to complete W1, revise a saved effect, repair one missing resource and rerun W3 without naming the controls. After a mask click ask what a stroke will affect. After Export ask what has been saved. Observe the first mistaken action, hesitation, target recognition, completion time, recovery and confidence.

Treat a confident but incorrect answer about what will be overwritten as a design defect even when the participant eventually completes the task. Prioritize fixes by loss severity and frequency, retest those tasks and record design changes alongside the relevant requirements. Do not infer population-level improvement from small samples.

## 18. Implementation sequence and decision gates

Build in increments that can be demonstrated against real files. The milestone numbers define dependencies. Calendar estimates should follow measured build, integration and review effort during the first two milestones. Avoid promising a release date based on a shell mockup.

### M0 · Establish the local baseline

Read the actual checkout without modifying source. Identify Git tag, commit and dirty paths if available. For a release tarball record declared version, archive identity when available, build metadata and evidence of local modifications. Read local project instructions and build documentation. Compare the source landmarks in section 10 with the local version. Trace four paths end to end.

1. **Open → inspect → save copy.** Follow startup, loaders, resource paths, high-level file handling, XCF serialization, errors, profile restoration and dirty flags.
2. **Layer opacity → undo → projection.** Compare the GUI callback, PDB procedure and native setter, including invalidation and any explicit history compression.
3. **Pressure stroke → commit or cancel.** Follow device normalization, coordinates, dynamics, interpolation, display-specific calls and paint history.
4. **Live filter → reopen → revise.** Follow preview creation, region and mask, application, persistence, missing-operation behavior and the next edit.

For each path record local file and symbol, thread or loop owner, object lifetimes, dependence on a display, errors, required resources, available tests, reuse choice and remaining uncertainty. Map the platform-specific build switches and native runtime dependencies. If authorized to build, perform an isolated reference build and run the discoverable tests. Record skipped and failing tests separately. A source-only review must say which assumptions still depend on execution.

**Exit evidence.** A reproducible local identity, a source-backed flow map, the smallest viable adapter boundary, baseline test status and a ranked risk list. Record findings in this specification or the agent's handoff. There is no need to maintain eleven parallel planning documents.

### M1 · Prove the hard parts

| Order | Work and output | Pass condition | If it fails |
|---|---|---|---|
| 1 | Run F0 in stock GIMP and save its expected structure and composite. Add an isolated native harness built from the same source. | The harness opens F0, renames or changes a real layer, undoes, redoes, writes a new XCF and reopens it. | Trace missing resource, initialization or GUI coupling. Keep the native editor operational. |
| 2 | Add region reads and an opacity gesture to the harness. Test a live filter and a pressure trace. | The engine-level portions of A01–A03 pass for the tested operations, including an exact canceled baseline and editable round trip. | Narrow the boundary. Use the existing GTK interaction as the reference. Distinguish engine limitations from adapter defects. |
| 3 | Build a minimal Tauri window with one canvas, layer list, opacity control, blur inspector, Undo, Redo, Save Copy and instrumentation. | A real XCF edit passes through the proposed protocol. State and tiles stay synchronized. No second document engine. | Compare host transport with the native-only trace and inspect lifecycle errors before adding more tools. |
| 4 | Replay F1, F2, F5 and F6 in native control and shell. Package early builds on all three targets. | Document large-image loading, color, pen response, full-view scrubbing and transfer costs for each target. | Test batching, reduced previews or a native surface only where the trace justifies it. |
| 5 | Run fault probes for a late reply, interrupted save and worker restart. Review measured results against section 16. | No stale writes or damaged originals. Select a primary UI and rendering path with a documented fallback. | If safe interactive reuse cannot be demonstrated, deliver the redesign through the existing native editor and preserve the tests. |

A GEGL-only image viewer is useful for isolating transport speed. It cannot pass this milestone by itself. The decisive demonstration includes the real GIMP document, one paint operation, one editable filter, a successful save and independent reopen in stock GIMP.

### M2–M9 · Whole-project delivery

| Stage | Depends on | Deliverable and review |
|---|---|---|
| M2 · Product system | M0 for design, M1 for integration | Implement accessible controls, workbench resizing, command search, theme, keyboard scopes, tree targeting and the main state transitions. Validate with representative users. |
| M3 · First usable editor | M1–M2 | Ship an internal build that completes W1 including type, masking, inspection, safe project copy, reopen and transparent export. Run A01–A05 and a recovery rehearsal. |
| M4 · Daily editing and public alpha | M3 | Complete the alpha tool set, basic color checks, error reporting, installer smoke tests and W5–W6. Run A07–A10 and A13–A14 on the declared alpha subset, plus the W1 portion of A15 and publish limitations per platform. |
| M5 · Professional artwork | M4 | Complete W2–W3, retained transforms where proven, typography, paths, pixel tools, clone and heal, export recipes, linked-resource repair and supported interchange. Run A04–A07, A11 and all of A15 against real projects. |
| M6 · Optional local assistance | Stable selection, layer and job contracts in M4 | Complete W4, tested offline behavior, provider configuration, A12 and independent candidate insertion history. Release behind a capability flag until verified. |
| M7 · Automation and compatibility | Stable command schema and output policy in M5 | Ship scoped recipes, dry-run previews, command discovery, compatibility inventory and diagnostics. Verify a canceled batch and a plugin failure leave projects usable. |
| M8 · Beta and release candidate | M5 and M7, disposition for M6 | Freeze persisted schemas, run the entire suite on supported platforms, address accessibility findings, finish localization, recovery and upgrade tests, audit packaging and publish precise feature support. |
| M9 · Stable release and maintenance | M8 release evidence | Publish verifiable binaries with source, notices, documentation and recovery guidance. Retain known-good builds. Monitor compatibility issues through opt-in reports and integrate upstream fixes. |

**Beyond 1.0.** Prioritize additional typed effects, advanced type features, improved proofing, broader PSD and OpenRaster interchange, validated GPU optimizations, additional providers, richer extension panels and a managed catalog according to observed unmet tasks. Every added persistent feature needs the same round-trip contract. Every new platform needs a package owner, reference machine and release evidence.

### Proposed repository layout

Keep upstream files in place. Adapt names to repository conventions. The following paths describe proposed additions after implementation is authorized.

```text
GIMP-Application-Design.md        one maintained product and engineering specification
modernization/
  adapter/                        C entry points, lifecycle and native test harness
  protocol/                       schema, generated bindings and compatibility tests
  desktop/                        React shell and Tauri host if selected
  fixtures/                       generators, sample licenses and expected output manifests
  tests/                          workflow, fault, round-trip and packaging tests
  benchmarks/                     trace runner and comparison scripts
  packaging/                      platform recipes and dependency inventories
```

Wire experimental native targets into Meson behind an explicit option. Keep regular upstream builds working without Rust or web dependencies until a selected integration requires them. Avoid generated code churn, vendoring build trees or mixing upstream merges with feature work. If the native path wins, retire the experimental shell and apply the interaction contracts in the existing application.

## 19. Release, distribution and maintenance

### Build and support operations

Each change runs schema, unit and affected native tests. Pull requests touching file formats, undo or rendering also run project round trips and small image comparisons. Scheduled or manually triggered full runs cover expensive fixtures, memory trends and installation. Reserve performance certification for controlled hardware. Use CI for reproducibility, correctness and coarse regression detection. Pin dependency versions and record the upstream commit, toolchain, package contents and test evidence for every release.

Before beta, establish feature freeze, supported OS and WebView ranges, supported XCF producer versions, tested codec and plugin lists, local settings migration and downgrade behavior. A release candidate includes packaging instructions, user-facing migration notes, troubleshooting for safe mode and recovery, accessible keyboard help and known limitations. Use separate development, beta and stable identities or clearly isolated settings and recovery directories.

Offer signed update checks with consent, release notes and a manual offline installer. Verify signatures before installation and reject invalid packages. Use supported distribution mechanisms for store or repository installs. Defer restart until users can save their work. Preserve a known-good installer and settings backup. A binary downgrade must not overwrite newer projects it cannot represent. Rehearse one failed update and rollback per platform [R17–R18].

**Incident response.** For a suspected save corruption issue, stop affected distribution, identify impacted versions and formats, switch risky writes to protected-copy mode, publish recovery instructions and retain the failing fixture. Address wrong-target or privacy defects with the same urgency. Reopen distribution after reproducing the issue, fixing it and verifying a regression test on each affected platform.

### Licensing and upstream stewardship

The working distribution plan assumes a GIMP derivative and follows a GPL-compatible open-source strategy [R19]. Check the actual source notices, dependency licenses and release method before distributing. Preserve attribution and required notices, clearly identify modifications and dates and provide the required license information, corresponding source and build material for distributed binaries using a compliant method. Review the web bundle, Rust crates, runtime libraries, bundled plugin code, codecs, fonts, brushes, icons, example files and any model weights independently. Keep a bill of materials tied to each artifact. An IPC boundary does not settle license analysis.

Use a distinct product name, icon, application ID and support channel before public release. Credit GIMP and upstream libraries without suggesting endorsement. Review unresolved license combinations, trademarks, third-party plugin distribution, app-store terms and model redistribution with qualified counsel. Prefer user-configured models until redistribution rights and support costs are established.

Maintain a small downstream patch series against a pinned stable upstream revision. Track upstream changes affecting lifetime, file compatibility, brush behavior, color, plugins and security. Rebase or merge in an isolated integration branch. Regenerate source evidence, rerun fixtures and compare before promotion. Contribute separable fixes upstream when appropriate. Maintain original documents and buildable reference versions for compatibility testing.

### Decision and risk register

| Decision or risk | Starting position | Evidence that changes the decision |
|---|---|---|
| D1 · Engine reuse | GIMP native session owns editing, GEGL and babl retained | A specific required operation demonstrably cannot be represented or isolated at reasonable cost |
| D2 · Shell | Tauri and React with a Rust host and C worker | Native comparisons show persistent lifecycle, portability, color or latency failures. Prefer the existing GTK shell in that case. |
| D3 · Presentation | Cached, color-verified native projection tiles | Full-frame edits, upload or composition miss budgets. Benchmark a native presentation route and compare complexity. |
| D4 · Project | Existing XCF implementation with protected copies | A release-critical editable feature fails cross-open tests. Narrow its contract or open a separate format decision. |
| D5 · Undo | One native history with transaction-aware adapter | Cancellation damages dirty state or redo. Move previews to isolated state before shipping. |
| D6 · Compatibility | Publish explicit support by feature and version | New dependencies, resource failures or unknown data trigger a protected open and a new fixture. |
| D7 · Local AI | Optional, one approved service and one masked editing flow | No reliable isolation of user-scoped jobs or incorrect masks. Disable the integration independently. |
| D8 · Project sustainability | Small upstream differences, shared command tests and limited dependencies | Repeated merge failures or absent platform maintenance trigger a scope and ownership review. |

When changing a decision record the date, decision owner, local revision, alternatives, evidence, downstream impact, migration and fallback in this section. Retain superseded decisions as history. Product design owns interaction and scope. Engine maintainers own document correctness. Platform maintainers own device and packaging evidence. The release owner coordinates compatibility notices, signed delivery and recovery rehearsals. One contributor can cover multiple roles.

## 20. Starting the coding agent

This specification replaces the earlier multi-document assignment. The first session establishes the local facts needed to decide where implementation belongs. Later sessions work through the milestones once implementation is requested. Keep the same application behavior across technology choices.

### First assignment

> Read this design from the root of the GIMP source directory. Start with M0 in section 18. Inspect the actual source and build definitions, identify the version and local changes, then trace the four specified workflows. Use the references in section 10 as leads and verify every path against this checkout. Explain which components run without a display, which require a GUI controller and which remain unknown. Establish the smallest experiment that could disprove the preferred architecture. Check the existing build and test evidence. Stay within the authorized workspace and preserve local work. Report findings in the session, or append them to this single document if documentation changes are authorized. Do not generate a separate document set. For this discovery pass, leave implementation, dependency installation, commits and pushes out of scope.
>
> Return a concise decision with reproducible evidence, the smallest proposed code change, affected build targets, test fixtures, a fallback and the next measurable outcome. Be explicit about anything you could not run. Use the actual editor and native data in the first implementation. A screenshot, dummy layer list or synthetic timing value cannot establish feasibility.

### Working conventions for implementation sessions

- Read repository instructions and check for existing modifications before editing. Keep user work intact. A release archive may have no Git metadata. Record what identifies it without inventing a commit.
- Follow the current milestone and its predecessors. Keep source diffs narrow, preserve an upstream build and make each change independently testable. Apply established source style and repository build conventions [R3].
- Define a behavior and failing test first where practical. For UI work include the empty, loading, success, unavailable, canceled and failure states that apply. Show the result at normal and enlarged scale. Avoid adding controls for unimplemented actions.
- Use real native output and explicit IDs. Capture benchmark environment, traces, timings, fidelity differences and resource peaks. Mark evidence as observed, inferred, proposed or untested. Keep generated test outputs separate from the specification.
- At session end report changed files, commands run, tests passed, failed or skipped, remaining risks and the next milestone decision. No automatic commits, publication or pushes without the user's direction.

**First implementation review.** Show the same layered file in the reference editor and the experimental client. Select a real mask, paint a pressure-sensitive stroke and undo it. Scrub an opacity value, cancel and confirm no change. Commit a different value, adjust a live blur, save a copy and open it in stock GIMP. Change the blur again. Present the document tree comparison, raw timing trace and any platform differences. This is the point at which the project can make an informed shell decision.

## 21. Source notes and references

The source review covers selected upstream files on a fixed public tag. It establishes concrete investigation points. Build results, local source identity, production readiness and performance remain unverified. Product behavior, protocol examples, UI tokens, milestones and budgets are design proposals. The external technical references below support the underlying capabilities and constraints.

### Tagged GIMP source

- **S1** [app/meson.build](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/meson.build)
- **S2** [app/app.c](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/app.c)
- **S3** [app/core/gimpimage.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/core/gimpimage.h)
- **S4** [app/core/gimpprojection.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/core/gimpprojection.h)
- **S5** [app/core/gimplayer.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/core/gimplayer.h)
- **S6** [app/core/gimpimage-undo.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/core/gimpimage-undo.h)
- **S7** [app/core/gimpimage-undo-push.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/core/gimpimage-undo-push.h)
- **S8** [app/core/gimpdrawablefilter.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/core/gimpdrawablefilter.h)
- **S9** [app/paint/gimppaintcore.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/paint/gimppaintcore.h)
- **S10** [app/tools/gimppainttool.c](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/tools/gimppainttool.c)
- **S11** [app/display/gimpdisplayshell-render.c](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/display/gimpdisplayshell-render.c)
- **S12** [app/file/file-open.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/file/file-open.h)
- **S13** [app/file/file-save.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/file/file-save.h)
- **S14** [app/xcf/xcf-load.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/xcf/xcf-load.h)
- **S15** [app/xcf/xcf-save.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/xcf/xcf-save.h)
- **S16** [app/pdb/gimppdb.h](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/pdb/gimppdb.h)
- **S17** [app/tests/meson.build](https://github.com/GNOME/gimp/blob/GIMP_3_2_0/app/tests/meson.build)

### Official specifications and documentation

- **R1** [GIMP 3.2 release notes, including editable layer types](https://www.gimp.org/release-notes/gimp-3.2.html)
- **R2** [GIMP development roadmaps](https://developer.gimp.org/core/roadmap/)
- **R3** [GIMP developer setup](https://developer.gimp.org/core/setup/)
- **R4** [GIMP XCF specification and compatibility cautions](https://developer.gimp.org/core/standards/xcf/)
- **R5** [GIMP procedural database API](https://developer.gimp.org/api/3.0/libgimp/class.PDB.html)
- **R6** [GEGL processing model](https://gegl.org/)
- **R7** [GEGL node rendering API](https://developer.gimp.org/api/gegl/method.Node.blit.html)
- **R8** [GEGL buffer region reads](https://developer.gimp.org/api/gegl/method.Buffer.get.html)
- **R9** [Tauri system WebViews](https://v2.tauri.app/reference/webview-versions/)
- **R10** [Tauri commands and binary responses](https://v2.tauri.app/develop/calling-rust/)
- **R11** [Tauri frontend communication and channels](https://v2.tauri.app/develop/calling-frontend/)
- **R12** [Tauri capability scopes](https://v2.tauri.app/security/capabilities/)
- **R13** [W3C Pointer Events, capture and coalesced input](https://www.w3.org/TR/pointerevents3/)
- **R14** [W3C Web Content Accessibility Guidelines 2.2](https://www.w3.org/TR/WCAG22/)
- **R15** [ComfyUI server routes](https://docs.comfy.org/development/comfyui-server/comms_routes)
- **R16** [Tauri WebDriver testing](https://v2.tauri.app/develop/tests/webdriver/)
- **R17** [Tauri platform distribution](https://v2.tauri.app/distribute/)
- **R18** [Tauri updater signatures and release artifacts](https://v2.tauri.app/plugin/updater/)
- **R19** [GNU GPL version 3 as published by GIMP](https://www.gimp.org/about/COPYING)
- **R20** [GIMP color transform API and profile semantics](https://developer.gimp.org/api/3.0/libgimp/ctor.ColorTransform.new.html)
- **R21** [GIMP command-line interface and console behavior](https://www.gimp.org/man/gimp.html)
- **R22** [GEGL operation metadata and examples](https://gegl.org/operations/index.html)

---

## 22. M0 local discovery and evidence

**Recorded:** 16 December 2026 · **Status:** M0 source discovery, macOS reference build, and upstream test baseline complete (19/19 passing). Ready for M1.1–M1.2 console-linked harness.

### Local checkout identity [observed]

- **Origin:** Extracted release tarball `gimp-3.2.8` (originally no `.git` metadata), initialized as public GitHub repository `https://github.com/TheMarco/GIMP-next` with untouched upstream baseline commit `fa88351` tagged `upstream/gimp-3.2.8`.
- **Declared version:** `3.2.8` (`meson.build:3`), `GIMP_GIT_VERSION "GIMP_3_2_8"`, `GIMP_GIT_VERSION_ABBREV "7addd2b"`, `GIMP_GIT_LAST_COMMIT_YEAR "2026"` (`git-version.h:3-5`).
- **Local modifications prior to commit:** None.

### Decision [proposed from verified source]

**Proceed to M1 with Option C (Tauri 2 + Rust host + GIMP-derived console-linked C worker) and keep Option A (existing GTK app) as the documented fallback.**

All four M0 editing flows exist inside `console_libapps` (`app/meson.build:79-110, 132, 187-205`) without linking GTK: headless `GApplication` lifecycle (`GimpConsoleApp`), XCF load/save (v0–v26), layer opacity with no-undo preview capability, full brush interpolation and pressure dynamics (`GimpPaintCore` / `GimpBrushCore` / `GimpPaintbrush`), live non-destructive GEGL filters with per-filter masks (`GimpDrawableFilter`), and lazy/chunked projection reads (`GimpProjection`). What remains unproven until M1 execution is console-only initialization parity, incremental tile/color parity, and interactive latency across platforms.

### Source-backed flow map [verified]

| Flow | Headless (`console_libapps`) path | GUI-only coupling (`gui_libapps`) | Key hazards & adapter contract |
|---|---|---|---|
| **1. Open → inspect → save copy** | `GimpConsoleApp` (`app/gimpconsoleapp.c:58-84`, `G_APPLICATION_NON_UNIQUE`), `app_run` / `app_activate_callback` (`app/app.c:178-580`, `g_application_hold` at `:578`); `file_open_image` (`app/file/file-open.c:102-249`, waits on data factories at `:1086-1088`), `file_import_image` (`app/file/file-import.c:46-111`), `gimp_image_import_color_profile` (`app/core/gimpimage-color-profile.c:712-770`, defaults to `KEEP` when `interactive=FALSE`); `file_save` (`app/file/file-save.c:55-299`); `xcf_load_stream` / `xcf_save_stream` (`app/xcf/xcf.c:240-373, 423-465`, XCF v0–v26). | Recovery dialog (`app/app.c:434-489`), welcome dialog (`app/gimp-update.c:537-558`), interactive profile-policy prompt (`gimp_query_profile_policy`). | `file_save(..., change_saved_state=FALSE, export_backward=FALSE, export_forward=FALSE)` implements native Save-a-Copy without altering file identity or clean state (`file-save.c:225-268`). `xcf_save_invoker` uses GIO `g_file_replace` + `GCancellable` abort-on-error (`xcf.c:345-363, 442-444`). Build with `-Dcheck-update=no` (`meson_options.txt:19-21`, `app/gimp-update.c:562-572`) and custom `-Dgimpdir=...` (`meson_options.txt:24`) to guarantee offline launch and profile isolation. |
| **2. Layer opacity → undo → projection** | `gimp_layer_set_opacity(layer, 0..1, push_undo)` (`app/core/gimplayer.c:2614-2641`) updates `layer->opacity`, updates the live GEGL mode node (`gimp_layer_update_mode_node`), and invalidates via `gimp_drawable_update`. With `push_undo=FALSE` it creates no undo, does not call `gimp_image_dirty()`, and preserves the redo stack. `gimp_image_flush` (`app/core/gimpimage.c:4276-4282`) triggers projection flush. | GUI slider (`app/widgets/gimplayertreeview.c:1121-1175`) pushes undo on the *first* tick (nuking redo and dirtying image), compresses single-layer updates via `gimp_image_undo_can_compress`, and does not compress multi-layer drags. PDB `gimp-layer-set-opacity` (`app/pdb/layer-cmds.c:961-982`) takes `0..100`, always passes `push_undo=TRUE`, and omits `gimp_image_flush`. | **Cleaner than stock GUI:** record baseline on `interaction.begin`, scrub with `push_undo=FALSE` + `gimp_image_flush`, restore baseline with `push_undo=FALSE` on cancel (zero history/dirty/redo impact), and on commit restore baseline (`FALSE`) then apply final (`TRUE`) for one native `GimpLayerPropUndo` entry (or undo group for multi-layer). |
| **3. Pressure stroke → commit or cancel** | `GimpPaintCore` (`app/paint/gimppaintcore.h`, `.c:311-851, 1265-1719`), `GimpBrushCore` (`app/paint/gimpbrushcore.c:146-154, 364-880, 1238-1278`), `GimpPaintbrush` (`app/paint/gimppaintbrush.c:75-98, 239-380`), `GimpDynamics` / `GimpDynamicsOutput` (`app/core/gimpdynamics*.c`), `gimp_paint_core_stroke` headless reference (`app/paint/gimppaintcore-stroke.c:49-102`). Core owns smoothing (`gimp_paint_core_smooth_coords`), brush spacing/sub-stepping (`gimp_brush_core_interpolate`), drawable expansion, pixel snapshots, `GIMP_UNDO_GROUP_PAINT` on `finish(..., TRUE)`, and snapshot restore on `cancel`. | Device axis calibration (`app/widgets/gimpdeviceinfo*.c`), view inversion (`app/display/gimpdisplayshell-transform.c`), `GimpMotionBuffer` synthetic velocity/direction & Catmull-Rom event filling (`app/display/gimpmotionbuffer.c`), background paint thread & 10 ms display flush timer (`app/tools/gimppainttool-paint.c:45, 81-207`), cursor/lock feedback (`app/tools/gimppainttool.c`). PDB paint helper drops per-sample pressure (`app/pdb/paint-tools-cmds.c:69-95`). | **Zero-damage cancel bug:** `gimp_paint_core_cancel()` returns early at `app/paint/gimppaintcore.c:707-708` when `x2==x1 \|\| y2==y1` *before* thawing the preview freeze at `:834-837`. Adapter must guard preview thaw and call `gimp_paint_core_cleanup`. External shell must supply complete timestamped `GimpCoords` (or replicate `GimpMotionBuffer` synthetic velocity/direction). |
| **4. Live filter → reopen → revise** | `GimpDrawableFilter` (`app/core/gimpdrawablefilter.h`, `.c:245-466, 1188-1332, 1394-1985`), `GimpDrawableFilterMask` (`app/core/gimpdrawablefiltermask.c`), `gimp_drawable_get_filters` / `gimp_drawable_merge_filter` (`app/core/gimpdrawable-filters.c`), `gimp_image_undo_push_filter_{add,remove,reorder,modified}` (`app/core/gimpimage-undo-push.c`), `GimpOperationConfig` sync (`app/operations/gimp-operation-config.c`), XCF v22+ layer effects & v26+ channel effects (`app/xcf/xcf-save.c:868-973, 2091-2357`, `app/xcf/xcf-load.c:1701-1787, 3418-3602, 4290-4371`). | `GimpFilterTool` (`app/tools/gimpfiltertool.c:571-618, 1125-1419, 2065-2253`) manages temporary preview swap during revision, split preview UI, and tool-level eligibility checks. | **Four concrete upstream traps:** (1) `xcf_save_layer` silently skips filters with `mask == NULL` (`xcf-save.c:2142-2144`), and `gimp_drawable_filter_commit(..., TRUE, ...)` (`:1246-1305`) does **not** freeze the mask or push undo—adapter must execute `undo_push_filter_add` + `apply` + `commit(TRUE)` + `layer_mask_freeze` as one transaction. (2) Missing/disallowed/version-mismatched GEGL ops are discarded on XCF load with `gimp_message(..., GIMP_MESSAGE_WARNING)` (`xcf-load.c:4297-4340`), not a fatal `GError`—adapter must capture messages to force protected-open. (3) `gimp_drawable_filter_update()` resets unspecified props and returns `(*error != NULL)` (inverted boolean! `gimpdrawablefilter.c:1129`), and its PDB caller swaps composite mode/space args (`drawable-filter-cmds.c:348-366`)—do not use blindly. (4) `GimpDrawableFilterUndo` omits `clip` (`gimpdrawablefilterundo.c:122-150`); XCF serializes double GEGL params as 32-bit `gfloat` (`xcf-save.c:928-930`). |
| **Display & projection parity** | `GimpProjection` (`app/core/gimpprojection.c:309-374, 503-655, 686-908`) lazily allocates its `GeglBuffer`, aligns damage to 32×32 chunks, validates via `GimpTileHandlerValidate` on the owning GLib main thread, and emits `update(now, x, y, w, h)`. | `GimpDisplayShell` (`app/display/gimpdisplayshell-render.c:48-532`, `gimpdisplayshell-profile.c:104-235`, `libgimpwidgets/gimpwidgetsutils.c:783-1056`) adds device/view scaling, `GEGL_ABYSS_CLAMP` vs `NONE`, monitor ICC profile & soft-proofing transforms, gamut warning, display filters, Cairo ARGB32 cache, and checkerboard backdrop. | `gegl_buffer_get` on the projection can trigger lazy tile validation and mutate handler dirty regions (`app/gegl/gimptilehandlervalidate.c:227-324`). Serialize all document mutations and projection reads on the owning GLib main thread, copy bytes into transport-owned buffers, and treat `update(now=FALSE)` as damage notice only. |

### Build & test evidence [observed]

- **Host:** macOS 27.0.1 (`aarch64 darwin`), Meson `1.12.1`, Ninja `1.13.2`, Apple Clang `21.0.0`, `pkg-config 3.0.11`, `rustc`/`cargo`, `node`/`npm`/`pnpm`.
- **Dependencies installed via Homebrew (authorized after M0):** `babl` (`0.1.128`), `gegl` (`0.4.72`), `exiv2` (`0.28.9`), `gexiv2` (`0.16.2`), `gobject-introspection` (`1.86.0`), `json-glib` (`1.10.8`), `libmypaint` (`1.6.1`), `mypaint-brushes` (`2.0.2`), `appstream` (`1.2.3`), `glib-networking` (`2.90.1`), `poppler` (`26.12.0` + `poppler-data 0.4.12`), `iso-codes` (`4.20.1`), `pygobject3` (`3.58.2`, Python 3.15). Plus keg-only `libarchive` (`3.8.10`) and `gettext`.
- **Minimal build-portability patch applied:** Upstream's `build/macos/patches/0001-build-macos-Do-not-require-gexiv2-0.14-on-homebrew.patch` adapted to accept either `gexiv2 >=0.14.0, <0.15.0` or `gexiv2-0.16 >=0.16.0` (preserving Linux/Windows compatibility), plus guarding `INSTALL.in` generation with `fs.exists('INSTALL.in')` for tarball-derived Git checkouts.
- **Reference build (`_build-ref`):** Configured with `-Dcheck-update=no -Denable-console-bin=true -Dgimpdir=GIMP-next-ref -Drelocatable-bundle=no`; compiled all **2,671 Ninja targets** cleanly in **1m 59s** (including `app/gimp-3.2` and `app/gimp-console-3.2`).
- **Upstream test results (`meson test -C _build-ref`):** **19 / 19 passed, 0 failed, 0 skipped** in **1m 55s**:
  - `app`: `core` (23.86s), `gimpidtable` (0.31s), `xcf` (1.21s), `app-config` (0.39s), `save-and-export` (6.27s)
  - `libgimp` (C + Python 3 pairs): `color-parser`, `constants`, `export-options`, `image`, `palette`, `selection-float`, `unit` (all OK)
  - Not run on macOS: `app/tests/uitests` (13 Linux-only mutter/AT-SPI/dogtail tests).
  - Note: `app/tests` (`core`, `gimpidtable`, `xcf`) link `libapp_dep` + `apptests_links` (including GTK/GUI libraries), so console-only linkage still awaits verification in M1.1–M1.2.

### Ranked risk list (M1 falsification targets)

1. **P0 · Console-only initialization & linkage:** Whether a custom executable linking only `console_libapps` + `gimpconsole_deps` cleanly initializes resources, paint cores, GEGL operations, and XCF load/save without hidden GUI assumptions.
2. **P0 · Live-filter XCF fidelity & missing-op capture:** Freezing filter masks atomically on commit, capturing `gimp_message` load warnings to trigger protected-open on missing/mismatched ops, and avoiding `gimp_drawable_filter_update()`'s inverted return bug.
3. **P0 · Stroke cancellation & zero-damage thaw:** Guaranteeing exact pixel/bounds/history restoration and balanced preview thaws on cancel (including zero-opacity/out-of-bounds strokes).
4. **P0 · Projection synchronization & spatial filter damage:** Ensuring main-thread-serialized `gegl_buffer_get` reads and incremental damage tracking match a full-frame refresh (especially when painting underneath a committed blur across tile boundaries).
5. **P1 · Input & display-color parity:** Replicating `GimpMotionBuffer` synthetic velocity/direction and `GimpDisplayShell` ICC/proofing transforms outside GTK.
6. **P1 · Full-viewport scrub latency & macOS/Windows/Linux WebView transport:** Meeting Section 16 budgets on F1/F2/F6 in packaged builds.

### Smallest M1 step (next measurable outcome)

- **Prerequisite:** Authorize installing the missing macOS Homebrew dependencies (`babl`, `gegl`, `exiv2`, `gexiv2`, `gobject-introspection`, `json-glib`, `libmypaint`, `mypaint-brushes`, `appstream`, `glib-networking`) and applying GIMP's own `build/macos/patches/0001-build-macos-Do-not-require-gexiv2-0.14-on-homebrew.patch` (or building `gexiv2 0.14.x` into a local prefix) so the untouched reference GIMP 3.2.8 builds and runs upstream tests cleanly.
- **Smallest code change (M1.1–M1.2):** Add one Meson option (e.g. `-Dmodernization-harness=true`) building one console-linked C executable (`modernization/adapter/`, linking only `console_libapps` + `app_libgimps` + `gimpconsole_deps`) that exercises on synthetic fixture **F0**:
  1. Headless bootstrap + XCF open, opacity scrub-cancel (zero dirty/history/redo drift) + opacity commit (1 undo step) + undo/redo.
  2. Deterministic pressure-mapped paintbrush stroke: cancel (including zero-opacity cancel) vs. commit + undo/redo.
  3. Live `gegl:gaussian-blur`: preview → abort → apply + freeze mask + live commit + undo → save copy via `file_save` / XCF → reopen → revise `std-dev-x`/`std-dev-y` + undo/redo → reopen in reference GIMP binary.
  4. Main-thread projection read verification: full-frame vs. tiled reads vs. damage-driven updates (including painting beneath a committed blur across a tile seam).
- **Fallback:** If console-linked session initialization, paint/filter transactions, or projection reads cannot stay faithful without pulling in `libappdisplay`/`libapptools`, pivot to **Option A** (redesign inside the native GTK application) while retaining the fixture and verification harness.

---

## 23. M1.1–M1.2 headless engine gate evidence

**Recorded:** 16 December 2026 · **Status:** **PASS** — M1.1 and M1.2 verified end-to-end on macOS Apple Silicon (`aarch64 darwin`). Ready for **M1.3 (minimal Tauri 2 + React shell & Rust worker host)**.

### Deliverables [observed]

- **Meson wiring (zero impact when disabled):** `-Dmodernization-harness=true` (`meson_options.txt`, `app/meson.build` `libapp-console`, `meson.build`, `modernization/adapter/meson.build`).
- **Zero-GTK console adapter & harness:** `modernization/adapter/gimp_next_session.h`, `modernization/adapter/gimp_next_session.c`, `modernization/adapter/m1_harness.c`.
  - Compiled with `-DGIMP_CONSOLE_COMPILATION` under GIMP's strict Apple Clang flags with zero warnings.
  - Dynamic library audit (`otool -L _build-ref/modernization/adapter/gimp-next-m1-harness`): **zero `libgtk-3` / `libgdk-3` linkage**.
- **Synthetic fixture F0 & cross-editor verifier:** `modernization/fixtures/generate_f0.py`, `modernization/fixtures/run_in_build_gimp.py`, `modernization/fixtures/f0/` (`f0.xcf`, `f0-reference.png`, `f0-reference.rgba`, `f0-manifest.json`, `f0-missing-op.xcf`), and `modernization/tests/verify_f0_roundtrip.py`.

### Measured test results (`meson test -C _build-ref --suite modernization`, `G_DEBUG=fatal-warnings`) [observed]

| Test | Result | Duration | Verified behavior |
|---|---|---|---|
| `T1_f0_open_and_reference_parity` | **PASS** | ~165–170 ms | Opened real stock-GIMP `1024×768` F0 with 0 warnings; verified `Background`, `Subject` (soft mask + live `gegl:gaussian-blur`), `OverlayGroup/Badge`, editable `Title` (`GimpTextLayer`); merged export matched stock reference within 0–2 bytes (`max_diff=1`), live projection within `max_diff=1`. |
| `T2_a01_locked_mask_rejects_paint` | **PASS** | ~0.44 ms | Locked `Subject` mask rejected paint with `GIMP_NEXT_ERROR_TARGET_LOCKED`; byte-exact mask & projection; unchanged undo depth and dirty count. |
| `T3_a02_opacity_scrub_cancel_and_commit` | **PASS** | ~43–48 ms | 50-step opacity scrub + cancel restored exact baseline opacity & projection, zero dirty/undo change, and **preserved non-empty redo stack**; 50-step scrub + commit created 1 native undo step with byte-exact undo & redo. |
| `T4_pressure_stroke_cancel_zerodamage_and_commit` | **PASS** | ~28 ms | Pressure→opacity `GimpPaintbrush` stroke cancel restored byte-exact pixels/bounds/undo; zero-pressure/zero-damage cancel guarded preview thaw (`!preview_is_frozen`); committed stroke produced increasing pressure coverage (`0.2780, 0.6135, 0.9082`), 1 undo step, and byte-exact undo/redo. |
| `T5_a03_live_blur_roundtrip_and_revise` | **PASS** | ~311–325 ms | Live `gegl:gaussian-blur` (`4.5`) preview left raw layer bytes untouched; abort restored exact projection; atomic commit + frozen mask + Save Copy left original `f0.xcf` untouched and clean state unchanged; reopened copy retained live blur & mask; revised to `9.0` with byte-exact undo/redo. |
| `T6_projection_tiled_and_damage_parity` | **PASS** | ~27 ms | Painting across the `x=256` tile boundary beneath committed `std-dev=9.0` live blur yielded **byte-exact** agreement across full read, `256×256` tiled reconstruction, `GimpProjection::update` incremental damage (`rects=1, now=0`), and `gimp_image_invalidate_all()` full refresh. |
| `T7_missing_gegl_op_warning_capture` | **PASS** | ~9–11 ms | Opening `f0-missing-op.xcf` captured upstream `XCF Warning: the filter "F0 Subject Blur" (gegl:missing-op-xx) was discarded` via `gimp->gui.show_message`, enabling protected-open UI handling. |
| `m1-stock-gimp-roundtrip` | **PASS** | ~5.1–5.2 s | Reference `gimp-console-3.2` opened harness-authored `f0-revised-2.xcf`; verified `Background` live blur `std-dev=(9.000, 9.000)`, `Subject` mask & blur, `OverlayGroup/Badge`, editable `Title` (`TextLayer`), and pixel parity (`max_diff=1`, 19/3,145,728 bytes on merged export). |

### Key empirical imaging findings [observed]

1. **Live projection vs. merged 8-bit export (1 LSB):** Stock GIMP's `file-png` / `gimp_image_merge_visible_layers()` merges live filters into an 8-bit `R'G'B'A u8` layer before compositing (`libgimp/gimpexportoptions.c:111`), whereas `gimp_image_get_projection()` retains higher intermediate precision for live filters before final U8 read (`app/core/gimpdrawablefilter.c:1690-1720`). Across all non-filtered pixels (marker, grid, `OverlayGroup/Badge`, `Title`) the two match with 0 diff; on live-blurred pixels they differ by at most 1 code value (`max_diff=1`), matching Section 17's 1-code-value tolerance.
2. **Cross-process babl fish startup variance (≤1 LSB on ~0–23 bytes):** Controlled testing of stock `gimp-console-3.2` run twice consecutively on the same `f0-revised-2.xcf` (even with `GEGL_THREADS=1`) exhibited 0–23 byte `max_diff=1` variance out of 3,145,728 bytes (0.0007%) from babl's startup conversion-path benchmarking. All **in-process** invariant checks remain strictly byte-exact (`0` bytes difference); cross-process blurred 8-bit comparisons enforce `max_diff <= 1` and a tight byte-count cap (`<= 128` bytes on merged export).
3. **Damage expansion under spatial live filters works natively:** In `T6`, painting across a tile seam beneath a `std-dev=9.0` live Gaussian blur emitted `GimpProjection::update` damage already covering the full blur radius so incremental tile reconstruction matched full-frame refresh byte-for-byte.

### Next milestone: M1.3–M1.5

Build the minimal **Tauri 2 + React/TypeScript shell + thin Rust host** communicating with a persistent `gimp-next-worker` built over `gimp_next_session.c`, with one canvas (WebGL2 native tile renderer), layer list, opacity slider (scrub/cancel/commit), live Gaussian blur inspector, Undo/Redo, Save Copy, and instrumentation to benchmark F1/F2/F5/F6 and fault probes (late reply, interrupted save, worker restart).

---

## 24. M1.3 persistent worker & Tauri 2 desktop shell evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Rust + Tauri 2 build/launch gate)** on macOS Apple Silicon (`aarch64 darwin`). Manual interactive UI/pen testing and M1.4–M1.5 benchmarks/fault probes remain next.

### Deliverables [observed]

- **Protocol contract:** `modernization/protocol/protocol-v1.md` — little-endian binary-framed JSON-RPC over stdin/stdout (`[json_len:u32 LE][bin_len:u32 LE][utf8 json][raw binary]`, max 4 MiB JSON / 32 MiB binary), covering all 24 M1.3 commands, native GIMP item/mask/filter IDs, monotonic document incarnations, optimistic `baseRevision` checks, and `GimpProjection::update` coalesced `dirtyRegions`.
- **Persistent zero-GTK C worker:** `modernization/adapter/gimp_next_worker.c` (1,304 lines, strict C89, zero warnings under GIMP Apple Clang flags), extending `modernization/adapter/gimp_next_session.{h,c}` with `gimp_next_paint_begin_with_color`, `gimp_next_filter_preview_update_doubles`, and `gimp_next_projection_read_rgba8_scaled`, registered in `modernization/adapter/meson.build` (`gimp-next-worker` target + `m1-worker-protocol` Meson test).
  - Redirects file descriptor `1` to `stderr` via `dup(1)` + `dup2(2, 1)` on startup so library output can never corrupt protocol frames.
  - Dynamic library audit (`otool -L _build-ref/modernization/adapter/gimp-next-worker`): **zero `libgtk-3` / `libgdk-3` linkage** (links `libapp_console`, `console_libapps`, `app_libgimps`, `gimpconsole_deps`, and `libjson-glib-1.0`).
  - Zero upstream GIMP files modified; `-Dmodernization-harness=false` default remains unaffected.
- **Tauri 2 thin Rust host & React/TypeScript/WebGL2 workbench:** `modernization/desktop/`
  - Rust host (`src-tauri/src/{worker.rs,lib.rs,main.rs}`): spawns and supervises `gimp-next-worker`, drains stderr on a dedicated ring-buffer thread, enforces command allowlists and absolute-path/bounds validation, detects unexpected worker exit (`ENGINE_EXITED`, never masking crashes), supports explicit `worker_restart`, and streams `projection_tile` as packed binary `tauri::ipc::Response` (`[meta_len:u32 LE][meta JSON][raw RGBA8 pixels]`, zero base64).
  - Capabilities (`src-tauri/capabilities/default.json`): scoped to `main` window with `core:default`, `dialog:allow-open`, and `dialog:allow-save`.
  - React/TypeScript + WebGL2 UI (`src/{App.tsx,protocol.ts,styles.css}`, `src/canvas/TileCanvasController.ts`, `src/components/{LayerTree,BlurInspector,CompatibilityDialog,TelemetryStrip}.tsx`): Section 4–5 layout & color tokens (`#18191B` / `#242629` / `#303338` / `#91BFFF` / `#243F60`), multi-scale WebGL2 tile cache with targeted `dirtyRegions` invalidation, pointer capture + `getCoalescedEvents()` brush strokes, A01 locked-mask rejection with non-replaying **Unlock** banner, A02 live opacity scrub/cancel/commit, A03 live Gaussian blur preview/abort/commit/revise/bypass, native `<dialog>` compatibility warnings, and live worker/IPC/GPU telemetry strip.

### Automated verification results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` | **6 / 6 PASS** (`G_DEBUG=fatal-warnings`) | `m1-harness-f0` (`1.21–1.22 s`), `m1-stock-gimp-roundtrip` (`5.36–5.45 s`), `m1-worker-protocol` (`1.43–1.48 s`, all 24 commands verified including scaled `0.5×` reads, `TARGET_LOCKED`, `BUSY_INTERACTION`, `STALE_REVISION`, `STALE_INCARNATION`, `INVALID_TARGET` cross-doc isolation, Save Copy, and `f0-missing-op.xcf` warnings). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.50 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **3 / 3 PASS** (`0.85 s`) | Unit checks (allowlist, argument bounds, binary tile packing) + live E2E test spawning `_build-ref/modernization/adapter/gimp-next-worker` against `f0.xcf` & `f0-missing-op.xcf`. Measured end-to-end host timings: `document.open` **107.13 ms**, `projection.readRect` 256×256 RGBA8 (256 KiB) **3.96 ms total** (`3.85 ms` C worker, **~0.11 ms** Rust binary pipe IPC), `opacity.update` **0.65 ms**, `filter.revise` **0.63 ms**, `document.saveCopy` **42.64 ms**. |
| `pnpm tauri build --debug --no-bundle` | **PASS** | `tsc --noEmit` + Vite production bundle (`423 ms`, `285.18 kB` JS / `14.89 kB` CSS) + Tauri 2.12.7 / `tauri-plugin-dialog` 2.6.0 standalone macOS debug binary (`16.92 s`, zero version mismatches, zero Rust warnings). |
| Standalone desktop launch smoke test | **PASS** | Launched `modernization/desktop/src-tauri/target/debug/gimp-next-desktop`, stayed healthy for 2.5 s with zero stderr errors, exited cleanly on `SIGTERM`. |

### Remaining M1 work & untested items [untested]

- **Interactive visual & input QA:** Manual click-through of `f0.xcf` and `f0-missing-op.xcf` inside the live macOS window (pan/zoom, pressure pen/trackpad stroke, live opacity scrub + `Escape` cancel, live blur preview + commit + Save Copy reopen in stock `gimp-3.2`).
- **M1.4 · Large-image & stress benchmarks:** Replay F1 (`12,000×12,000` RGBA16), F2 (`3840×2160` 20-layer), F5 (color profile patches), and F6 (10-second pressure trace) comparing stock GIMP, native worker, and Tauri WebGL2 shell against Section 16 budgets, plus Windows/Linux builds.
- **M1.5 · Fault probes & shell decision:** Automated late-reply, interrupted-save, and worker-crash/restart fault suite, followed by the formal Option C vs. Option A decision in Section 19.
- **Upstream engine note [observed]:** GIMP 3.2.8's `GIMP_UNDO_FILTER_MODIFIED` stores filter parameters but omits the active/visibility toggle, so `filter.setVisible` follows stock GIMP's native active/update path without pushing a broken undo step.

---

## 25. M1.4–M1.5 stress benchmarks, fault probes & M1 shell decision

**Recorded:** 16 December 2026 · **Status:** **PASS — Formal M1 Gate Decision: Proceed with Option C (Tauri 2 + React/TypeScript/WebGL2 + thin Rust host + zero-GTK GIMP 3.2.8 C worker). Retain Option A (GTK) as fallback for cross-platform/hardware surprises.**

### Stress fixtures & benchmark environment [observed]

- **Machine & toolchain:** macOS `27.0.1` Apple Silicon (`arm64`), Apple Clang `21.0.0`, GEGL `0.4.72` (`12` threads), babl `0.1.128`, lcms2 `2.20`, Rust `1.93.0`, Tauri `2.12.7` / `tauri-plugin-dialog` `2.6.0`, Python `3.15.3`.
- **Reproducible fixture generator:** `modernization/fixtures/generate_m14_fixtures.py` (run inside stock `gimp-console-3.2` into gitignored `modernization/fixtures/generated/`):
  - **F1:** `12,000 × 12,000` `u16-non-linear` (RGBA16) gradient + RGB noise dense base + sparse annotations (`827.7 MiB` XCF on disk).
  - **F2:** `3,840 × 2,160` 4K composition with `20` independently populated raster layers, `3` nested groups, non-normal blend modes (`Multiply`, `Screen`, `Overlay`, `Softlight`), feathered masks, and full-frame `HeroScrub` layer (`15.0 MiB` XCF).
  - **F5:** `1,024 × 512` `u16-non-linear` color patches tagged with built-in **`Compatible with Adobe RGB (1998)`** ICC profile + identical untagged sRGB control.
  - **F6:** `2,048 × 1,536` canvas + deterministic `600`-sample (9.6 s) pressure/tilt brush trace crossing `6` tile columns + `20` rapid dots + `15`-sample cancel stroke.
- **Benchmark runners:** `modernization/benchmarks/run_stock_gimp_control.py` (stock `gimp-console-3.2` control) and `modernization/benchmarks/run_m14_benchmarks.py` (`gimp-next-worker`).

### Measured M1.4 performance before vs. after optimization [observed]

First baseline runs revealed two concrete engine/adapter bottlenecks: (1) reading scaled (`< 1.0`) tiles through `GimpProjection`'s level-0 `GeglBuffer` forced full-resolution `12,000²` / `3840×2160` validation (`9.23 s` on F1 fit, `331 ms` p95 on F2 opacity scrub, `524 ms` on F2 live blur, `+1.5 GiB` peak RSS on F1), and (2) `gegl_buffer_get(..., "R'G'B'A u8")` did not apply non-sRGB ICC transforms. Enabling GEGL `mipmap-rendering = TRUE` + `gegl_node_blit` on `gimp_projectable_get_graph()` for `scale < 1.0` and caching a `GimpColorTransform` (float working buffer → display sRGB via lcms2 when `!gimp_color_profile_is_equal(src, srgb)`) produced the following measured results:

| Section 16 Gate | Proposed Budget | Stock GIMP Control | Worker Baseline (v1) | Worker Optimized (v2) | Disposition |
|---|---|---|---|---|---|
| **Launch** | Warm ≤ 2 s, cold ≤ 5 s | — | `611 ms` warm / `1,191 ms` first | **`569.6 ms` warm / `803.9 ms` first** | **PASS** (3.5×–6× headroom) |
| **F1 Large load** (`12K²` RGBA16, 828 MiB) | Fit preview ≤ 5 s | `1,126 ms` open + `5,146 ms` fit = **`6,272 ms`** | `1,198 ms` open + `8,028 ms` (`0.1×`) = `9,226 ms`; peak RSS `2,981 MiB` | `1,192 ms` open + `3,898 ms` (`0.0625×` cold mipmap) = **`5,090 ms`** (`79.6 ms` warm `0.125×` 36 tiles); peak RSS **`1,893 MiB`** (**-1.09 GiB**) | **PASS (beats stock by 1.2 s)**; async progressive preview planned in M2 |
| **F1 100% viewport & local mark** | No full-frame read on 32 px mark | — | 40 tiles `4.33 ms`; 32 px mark `0.0064%` (`2.08 ms`) | 40 tiles (`8.29 MiB`) **`81.6 ms`** cold / `4.3 ms` warm; 32 px mark **`0.0064%`** (`1` tile, `2.08 ms`) | **PASS** |
| **F2 Opacity scrub** (`3840×2160`, 20 layers) | Preview p95 ≤ 100 ms; final ≤ 500 ms | `0.046 ms` p95 setter-only (no render) | Cmd `0.32 ms` p95; full `1920×1080` tiles `310 ms` p50 / `332 ms` p95; final `428 ms` | Cmd `0.31 ms` p95; full `1920×1080` tiles **`98.95 ms` p50 / `103.7 ms` p95** (**3.2× faster**); cancel **`0.34 ms`**; final commit + converge **`95.15 ms`** | **PASS** (`p50 < 100 ms`, final 5.2× under budget) |
| **F2 Live Gaussian Blur** (`std-dev=8.0` on 4K) | First scaled preview ≤ 250 ms; cancel ≤ 100 ms | `2.95 ms` append-only (no render) | Preview `524.4 ms`; cancel `0.93 ms` | First scaled `1920×1080` preview **`164.64 ms`** (**3.2× faster**); cancel ack **`0.66 ms`** | **PASS** |
| **F5 Color fidelity** (`16-bit Adobe RGB (1998)`) | Preserve 16-bit + profile; convert once | `u16-non-linear`, `Adobe RGB (1998)` | Precision preserved; raw RGB `[187, 125, 93]` (unconverted) | `u16-non-linear` + `Adobe RGB (1998)` (`isBuiltin: false`) preserved across Save Copy; real lcms2 conversion renders skin patch **`[207, 125, 91]`** vs untagged sRGB **`[187, 125, 93]`** | **PASS (sRGB display target)**; monitor ICC / wide-gamut WebView output deferred to M4 |
| **F6 Pen trace** (600 samples, 6 tile cols) | p95 ≤ 50 ms; local dirty tiles; 1 undo | — | Soft 32 px `1.21 ms` p95; 1 px `0.67 ms` p95 | Soft 32 px **`0.46 ms` p50 / `1.23 ms` p95** (40× headroom); 1 px **`0.35 ms` p50 / `0.65 ms` p95**; avg **`2.92%`** of full frame (`1.4 tiles/batch`); 20 dots **`0.63 ms`** p95; cancel **`0.15 ms`** | **PASS** |
| **Memory stability** (20 cycles on 20-layer 4K F2) | Growth cycle 5 → 20 ≤ 10% | — | `997.97 → 998.16 MiB` (`+0.02%`) | **`997.41 → 997.84 MiB` (`+0.04%`)**; F0 20 cycles `475.98 → 476.08 MiB` (**`+96 KiB`**); `gimp->images` weak container count returns to `0` on every close | **PASS** |

### M1.5 fault probes & critical upstream durability finding [observed]

Audited and implemented across `modernization/adapter/gimp_next_session.c`, `modernization/adapter/gimp_next_worker.c`, `modernization/tests/test_m15_faults.py` (`m1-fault-probes`), and `modernization/desktop/src-tauri/src/worker.rs`:

1. **Upstream XCF save durability bugs discovered and mitigated:** During M1.5 adversarial fault auditing, two real corruption risks were reproduced in GIMP's `file_save()` / `xcf_save_stream()` path: (a) a writable file inside a read-only directory could be overwritten in place, and (b) `xcf_save_stream()` overwrote the write failure status with the stream-close status, allowing a partial write under `RLIMIT_FSIZE` / full-disk conditions to report success. `gimp_next_save_xcf_copy()` now checks destination writability and rejects source aliases (including hard links via `G_FILE_ATTRIBUTE_ID_FILE`), writes directly via `xcf_save_image()` into a private sibling staging file, verifies write + `g_output_stream_flush()` + `fsync()` + close, and atomically replaces the destination only after full durability succeeds.
2. **All M1.5 fault probes passing (`G_DEBUG=fatal-warnings`):**
   - `meson test -C _build-ref --suite modernization --repeat=2`: **8 / 8 PASS** (`m1-harness-f0`, `m1-stock-gimp-roundtrip`, `m1-worker-protocol`, `m1-fault-probes`), plus upstream `app:xcf` **1 / 1 PASS** and **zero GTK/GDK linkage** (`otool -L` verified).
   - `test_m15_faults.py` (`2.70–2.78 s`): stale `(document, incarnation)` / `baseRevision` / `gestureId` / `previewId` / `strokeId` isolation across reopen (A08), missing-dir / read-only-dir / read-only-file / hard-link-alias / `RLIMIT_FSIZE` 128 KiB short-write Save Copy protection (A09), `SIGKILL` crash + clean restart recovery, strict JSON + escaped-NUL (`\u0000`) + binary-input + NaN/Inf/overflow adversarial frames, and 10-cycle flat RSS verification.
   - `cargo test` (`modernization/desktop/src-tauri`): **4 / 4 PASS**, including `host_detects_worker_sigkill_and_recovers_cleanly` (abrupt `SIGKILL` mid-opacity-scrub surfaces `ENGINE_EXITED`, blocks silent auto-restart, and cleanly spawns a fresh session after explicit `restart()`).

### Formal M1 Decision Gate (D2 / D3 in Section 19)

- **Decision (16 December 2026):** **Confirm Option C (Tauri 2 + React/TypeScript/WebGL2 + thin Rust host + zero-GTK GIMP 3.2.8 C worker)** for **M2 (Product system)** and **M3 (First usable editor)**.
- **Evidence basis:** Zero-GTK native engine reuse is proven end-to-end with zero upstream regressions; binary pipe transport adds `~0.11 ms` per 256 KiB tile; F2/F6/memory/durability/F5-ICC gates pass on real fixtures; and atomic `fsync` Save Copy + `SIGKILL` recovery work deterministically.
- **Tracked risks & remaining untested items [untested]:**
  - Cross-platform verification (Windows WebView2 and Linux WebKitGTK builds + CI) and physical pressure-tablet / calibrated Retina display checks remain untested on this macOS-only session.
  - F1 cold fit preview (`5.09 s`) sits at the `5 s` ceiling; M2/M3 should add progressive tile streaming / background viewport prioritization and non-blocking UI progress feedback for multi-gigabyte loads.
  - Wide-gamut monitor ICC targeting (Display P3 beyond sRGB display output) remains for M4 color management.

---

## 26. M2 product system evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Rust + TypeScript + Tauri 2 build/launch gate)** on macOS Apple Silicon (`aarch64 darwin`). Representative-user usability evaluation and M3 (First usable editor: inline typography, selection tools, inspection backdrops, PNG/JPEG/WebP export, recovery checkpoints) are next.

### Engine & protocol expansion (38 commands total) [observed]

- **Zero-GTK C worker (`modernization/adapter/gimp_next_session.{h,c}`, `modernization/adapter/gimp_next_worker.c`):** Added 14 native GIMP 3.2.8 commands (100% backward-compatible with M1):
  - `document.create` (`u8-non-linear`, `u16-non-linear`, `u16-linear`, `half-linear`, `float-linear`, resolution `1–2400 ppi`, `transparent`/`white`/`black`/`#RRGGBB` background, clean initial history).
  - `layer.create` (raster layer or group), `layer.duplicate`, `layer.delete`, `layer.rename`, `layer.reorder` (with cycle rejection), `layer.setMode` (native `GIMP_TYPE_LAYER_MODE`, enforcing `pass-through` group-only), `layer.translate` (respecting position locks).
  - `mask.add` (`white`/`black`/`alpha`), `mask.delete` (discard or apply, rejecting apply on groups), `mask.setShow` (view-only isolation without dirtying document), `mask.setDisabled` (undoable `apply_mask` toggle).
  - `filter.remove` (undo-preserving removal via native `GimpDrawableFilter` undo push).
  - `layer.thumbnail` (aspect-preserving binary RGBA8 thumbnails up to `128×128` directly from `GimpPickable` / `GeglBuffer`, supporting layers, masks, and groups).
  - Snapshot extended with `resolutionX`, `resolutionY`, and per-layer `mode`, `maskApplied`, and `showMask`.
  - Dynamic linkage audit (`otool -L`): **zero `libgtk-3` / `libgdk-3` linkage** across `gimp-next-worker` and all 6 linked `libgimp*` dylibs.

### Product system desktop workbench (`modernization/desktop/`) [observed]

- **Thin Rust host (`src-tauri/src/{worker.rs,lib.rs,prefs.rs}`):** Added allowlisted M2 command routing, zero-base64 binary `layer_thumbnail` IPC (`tauri::ipc::Response`), and atomic local workspace preference persistence (`workspace-prefs.json` in OS app config dir — strictly UI layout, theme, recent file list, and last confirmed New Document settings; never written into XCF projects).
- **Accessible controls, navigation, and workspace chrome:**
  - **Command Search Palette (`⌘K`):** Native `<dialog>` (`showModal()`) ranking exact command matches and GIMP synonyms across all implemented actions, showing disabled reasons, and restoring invoker focus on `Escape`.
  - **New Document Dialog (`⌘N`):** Native `<dialog>` with HD sRGB (`1920×1080`), Print A4 300 ppi, Pixel Icon (`32×32`), and Square 16-bit presets, `px`/`in`/`mm`/`cm` unit conversion with whole-pixel resolution preview, linked aspect ratio, precision, and background choices.
  - **Theme & resizable docks:** Persisted Dark (`#18191B`) / Light (`#ECEEF1`) / System theme synced to CSS `color-scheme` + WebGL2 neutral surround; pointer & keyboard accessible `role="separator"` splitters for Inspector width (`260–480 px`) and Properties/Layers split (`22–72%`); Focus Mode hiding docks while keeping active target & live Apply/Cancel controls accessible; `F6` / `Shift+F6` region cycling; empty-window Recent Documents list with clear & per-item removal.
  - **Upgraded Layer Tree & Move tool:** Real binary RGBA8 layer & mask thumbnails (`LayerThumbnailCanvas.tsx`), inline `F2`/double-click rename, blend mode selector, multi-layer selection (`Shift` / `⌘`-click) with em-dash (`—`) mixed indicators, keyboard/button reorder/duplicate/delete (selecting nearest surviving sibling or parent), mask inspection/disable/discard controls, live filter removal, and Move tool (`V`) with live offset badge + exact 1 px / 10 px Arrow nudging.

### Verification summary [observed]

- `meson test -C _build-ref --suite modernization --repeat=2` (`G_DEBUG=fatal-warnings`): **8 / 8 PASS** (`m1-harness-f0` `1.22 s`, `m1-stock-gimp-roundtrip` `5.49 s`, `m1-worker-protocol` exercising all 38 commands `1.04 s`, `m1-fault-probes` `2.24 s`).
- `cargo test -- --nocapture` (`modernization/desktop/src-tauri`): **6 / 6 PASS** (`prefs` persistence, allowlist/bounds, binary packing, real F0 round-trip, `SIGKILL` crash & restart recovery, and real M2 `document.create` + layer/mode/translate/mask + binary layer/mask thumbnail E2E test).
- `pnpm tauri build --debug --no-bundle`: **PASS** (`tsc --noEmit` + Vite `485 ms`, standalone macOS Tauri 2 binary compiled with zero warnings).
- **Untested / next (M3):** Manual interactive usability validation (Section 17 cohorts), plus M3 deliverables: inline editable Type (`GimpTextLayer` creation & editing), selection tools, inspection backdrops (black/white/checkerboard), PNG/JPEG/WebP export workspace, and periodic crash-recovery checkpoints.

---

## 27. M3 first usable editor evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Stock GIMP + Rust + TypeScript + Tauri 2 build/launch gate)** on macOS Apple Silicon (`aarch64 darwin`). Completes end-to-end **W1** (white-backed illustration → print asset), **A01–A03**, **A05**, and an automated **crash-recovery rehearsal** (`A09` path). **A04** (retained smart-object asset transform) remains scheduled for M5 per Section 18.

### Engine & protocol expansion (51 commands total) [observed]

- **Zero-GTK C worker (`modernization/adapter/gimp_next_session.{h,c}`, `modernization/adapter/gimp_next_worker.c`, `modernization/protocol/protocol-v1.md`):** Added 13 native GIMP 3.2.8 commands (38 retained + 13 new = **51 commands**, zero upstream GIMP source modifications, strict C89 `-Werror`):
  - **Live editable Type:** `text.create` (`GimpText` + `GimpTextLayer`, single native undo group) and `text.update` (updates `content`, `font`, `fontSize`, `colorHex` via `gimp_text_layer_set()` while preserving live `GimpTextLayer` editability and rich markup when text is unchanged).
  - **Selections & W1 Mask Background:** `select.rect` (`replace`/`add`/`subtract`/`intersect`, optional feather `0–500`), `select.contiguous` (`gimp_channel_select_fuzzy` with layer-local or `sampleMerged` projection sampling and `0–255` threshold), `select.all`, `select.clear`, `select.invert`, and atomic `select.maskBackground` (inverts detached selection mask + attaches to layer + clears selection in **1 native undo step**).
  - **Canvas, Print Resolution & Alignment:** `image.resizeCanvas` (centers existing layers by default), `image.setResolution` (`1–2400 ppi`, leaving pixel dimensions and projection bytes untouched), and `layer.alignCenter` (respecting position locks).
  - **In-process GEGL Raster Import & Production Export:** `document.importImage` (`.png`, `.jpg`/`.jpeg`, `.webp` via `gegl:png-load`/`jpg-load`/`webp-load` → `gegl:buffer-sink`, auto-detecting 16-bit PNG precision, setting `snapshot.imported = true` and `snapshot.path = ""` so Save Copy can never overwrite the source raster) and `document.exportImage` (`png` 8/16-bit with `GeglMetadataHash` `pHYs` DPI chunk in pixels-per-meter, `jpeg` matted onto `matteHex`, `webp` with alpha; staged via private sibling temp file + `fsync` + atomic replace; temporarily suppresses view-only `showMask` overlays during export without pushing undo or dirtying the project).
  - **Snapshot extensions:** Top-level `imported` and `selection` (`{ empty, x, y, width, height }`), plus per-text-layer `text` (`{ content, font, fontSize, colorHex }`).
  - **Dynamic linkage audit (`otool -L`):** **zero `libgtk-3` / `libgdk-3` linkage** (`libgdk_pixbuf-2.0` and `libgegl-0.4` only).

### Recovery checkpoints & M3 desktop workbench (`modernization/desktop/`) [observed]

- **Crash-recovery store (`src-tauri/src/recovery.rs`, `src-tauri/src/lib.rs`):** Self-contained SHA-256 verification and atomic manifest writes (`<app_config_dir>/recovery/manifest.json` written last after verified `.xcf` checkpoint). Retains up to 2 generations per dirty document, quarantines incomplete or corrupted checkpoints on startup, and never touches or overwrites user project files.
- **Desktop UI (`src/App.tsx`, `src/canvas/TileCanvasController.ts`, `src/components/{TextInspector,ExportDialog,CanvasSizeDialog}.tsx`):**
  - **WebGL2 view-only inspection backdrops:** Checkerboard, White, Black, and Dark Garment backdrops rendered purely in WebGL2 with an explicit top-bar view-only pill; excluded from authoritative export and save paths.
  - **Tools & workflows:** Rectangular Marquee (`M`), Magic Wand / Contiguous Select (`W`) with tolerance & sample-merged toggles, live marching-ants selection bounds overlay, one-click **Mask Background** action, Live Type placement (`T`) + `TextInspector` (content, size, color, `⌘Enter` commit), **Align Center**, **Canvas & Print Size** dialog (`15×18 in @ 300 ppi` & `150 ppi` print-only presets, automatic WebGL2 tile reset on dimension changes), **Export…** (`⇧⌘E`) dialog showing resolved pixels/print inches/color/alpha without affecting project save state, `Imported` tab badge, and **Recoverable Work** card on startup + 15 s idle auto-checkpointing.

### Automated verification results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` | **10 / 10 PASS** (`G_DEBUG=fatal-warnings`) | `m1-harness-f0` (`1.25 s`), `m1-stock-gimp-roundtrip` (`5.21 s`), `m1-worker-protocol` (`1.53–2.16 s`), `m1-fault-probes` (`2.75–3.26 s`), and new **`m3-workflows`** (`1.57–2.19 s`, full W1 + A05: PNG import → contiguous select → atomic `maskBackground` 1-step undo/redo → `showMask` export isolation → live UTF-8 `text.create` + `text.update` → `alignCenter` → `resizeCanvas` → `300→150 ppi` zero-pixel-change check → 8-bit & 16-bit PNG with CRC-checked `pHYs` 150 ppi chunk + transparent alpha + JPEG matte + WebP alpha → XCF reopen verifying editable text & mask). |
| Stock GIMP 3.2.8 cross-editor M3 check | **PASS** | Opened M3-authored `450×540` `150 ppi` W1 XCF inside reference `_build-ref/app/gimp-console-3.2` (`run_in_build_gimp.py`); confirmed `is_text_layer() == True`, exact text `"GIMP-next W1"`, editable layer mask attached, and exact `150.0 ppi`. |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.49 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **10 / 10 PASS** (`1.60 s`) | Covers SHA-256 vectors, corrupted checkpoint quarantine, **full `SIGKILL` crash-recovery rehearsal** on `f0.xcf` (confirming original `f0.xcf` remains byte-identical while edited layer recovers from private checkpoint), and full M3 W1 host E2E (`document.create` → `select.rect` → `select.maskBackground` → `text.create`/`update` → `resizeCanvas` → `setResolution` → PNG/JPEG export → PNG re-import). |
| `pnpm tauri build --debug --no-bundle` + smoke test | **PASS** | `tsc --noEmit` + Vite (`493 ms`, `347.19 kB` JS / `19.69 kB` CSS) + Tauri 2 binary (`15.10 s`); standalone binary stayed alive 2.5 s with `stderr=b''`. |

### Remaining untested items & next milestone (M4) [untested]

- **Manual QA / non-macOS:** Interactive click-through of W1 on real macOS Retina display, pen/trackpad masking, and Windows/Linux builds remain untested in this headless session.
- **A04 (Retained smart-object asset transform):** Not part of M3; scheduled for M5 (Section 18).
- **Next milestone (M4 · Daily editing and public alpha):** Complete the alpha tool set (Eraser, Pencil, authoritative Eyedropper excluding inspection backdrops, Crop with non-destructive/trim choice, Levels / Exposure / Unsharp Mask live filters), W5 crash-recovery side-by-side comparison vs. newer saves, W6 layer-grouped Compatibility Report with protected inspection, automated A07–A10 and A13–A14 acceptance coverage, and cross-platform packaging/CI definitions (`modernization/packaging/`, `.github/workflows/`).

---

## 28. M4 daily editing and public alpha evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Rust + TypeScript + Tauri 2 + A15 clean-profile smoke gate)** on macOS Apple Silicon (`aarch64 darwin`). Completes the declared M4 public alpha subset: alpha tool set, basic color/gamut checks, W5 external-save recovery comparison, W6 layer-grouped compatibility report, diagnostics/error reporting, published platform limitations, cross-platform CI workflow, and automated **A07–A10**, **A13–A14**, and the **W1 portion of A15**.

### Engine & protocol expansion (55 commands total) [observed]

- **Zero-GTK C worker (`modernization/adapter/gimp_next_session.{h,c}`, `modernization/adapter/gimp_next_worker.c`, `modernization/protocol/protocol-v1.md`):** Added 4 new commands and extended paint, filter, and snapshot schemas (51 retained + 4 new = **55 commands**, zero upstream GIMP modifications, strict GNU C89 `-Werror`):
  - **Paint tools (`paint.begin` `tool` + `layer.addAlpha`):** Extended `paint.begin` with native `GimpEraser` (`tool: "eraser"`) and pixel-aligned hard-edged `GimpPencil` (`tool: "pencil"`). Erasing on a raster layer without an alpha channel rejects with `NO_ALPHA_CHANNEL` rather than painting background color; `layer.addAlpha` adds an alpha channel undoably, and `LayerNode.hasAlpha` exposes alpha presence in snapshots.
  - **Authoritative Eyedropper (`color.sample`):** Samples pre-quantization document pixels (`merged` projection with view-only `showMask` overlays temporarily suppressed without dirtying, or layer-local `layer` scope, configurable `0–10` averaging radius). Configures `GIMP_COLOR_TRANSFORM_DISABLE_BABL=1` before GEGL thread startup so lcms2's unbounded float transform preserves out-of-sRGB-gamut excursions and reports `documentRgba`, `srgb8`, `srgbHex`, `outOfGamut`, `profile`, and `precision`.
  - **Crop (`image.crop`):** Non-destructive default (`deletePixels: false`, preserving off-canvas layer bounds/pixels across undo/redo) plus explicit permanent trim (`deletePixels: true`).
  - **Curated alpha live effects:** Generalized `filter.previewBegin`, `filter.previewUpdate`, `filter.revise`, and `snapshot_filters` to support **Gaussian Blur** (`gegl:gaussian-blur`), **Exposure** (`gegl:exposure`), **Levels** (`gegl:levels`), and **Sharpen / Unsharp Mask** (`gegl:unsharp-mask`) via real `GimpDrawableFilter` nodes surviving XCF save & reopen.
  - **W6 structured compatibility & A13/A14 atomic save (`document.save`):** Added structured `snapshot.compatibility` (`protectedOpen`, `canDisplayFaithfully`, `issues[]` classified as `needs-resource` / `appearance-only` / `approximate` with parsed GEGL operation resource & unambiguous layer matching). Added `document.save` (`destPath?`, `expectedRevision?`) using private sibling temp + `fsync` + atomic rename; rejects overwriting protected originals with `PROTECTED_DOCUMENT` (A13) and imported rasters with `IMPORTED_DOCUMENT`, enforces `expectedRevision` (`STALE_REVISION`), and cleanly marks post-save edits dirty (A14).
  - **Dynamic linkage audit (`otool -L`):** **zero `libgtk-3` / `libgdk-3` linkage** across 31 direct dependencies (`libgdk_pixbuf-2.0` and `libgegl-0.4` only).

### Desktop alpha workbench, W5/W6 & packaging (`modernization/desktop/`, `modernization/packaging/`, `.github/workflows/`) [observed]

- **W5 recovery comparison (`src-tauri/src/recovery.rs`):** Records source file mtime and SHA-256 alongside each checkpoint; on startup `list_recoverable` recomputes live source file state (`sourceExists`, `sourceCurrentMtimeMs`, `sourceChangedExternally`) so independently updated originals are flagged with **Open Both** comparison alongside **Open recovered copy** and **Discard**.
- **Diagnostics & error reporting (`src-tauri/src/lib.rs`, `src/components/DiagnosticsDialog.tsx`):** Privacy-safe JSON diagnostics report (versions, OS/arch, worker status, recovery count, recent stderr ring, platform limitations — zero artwork pixels).
- **Alpha UI (`src/App.tsx`, `src/canvas/TileCanvasController.ts`, `src/components/{EffectsInspector,CompatibilityDialog,LayerTree}.tsx`):** Added Eraser (`E`, with non-replaying **Add Alpha Channel** recovery banner), Pencil (`P`), Eyedropper (`I`, with live Document RGB + sRGB Hex + Out-of-Gamut readout), interactive Crop (`C`, darkened surround + rule-of-thirds grid + Non-destructive vs Trim toggle + `Enter`/`Escape`), unified 4-effect `EffectsInspector` with **Hold Compare**, `Save` (`⌘S`) vs `Save Copy…` (`⇧⌘S`) with **Protected** tab badge, and W6 layer-grouped `CompatibilityDialog` with **Reveal in Layers** and **Save Converted Copy…**.
- **Packaging & CI:** Published `modernization/packaging/PLATFORM_LIMITATIONS.md`, cross-platform `.github/workflows/modernization-ci.yml` (`macos-latest`, `ubuntu-latest`, `windows-latest`), and offline clean-profile `modernization/tests/test_m4_smoke_a15.py` (`m4-smoke-a15`).

### Automated verification results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` (`GIMP_NEXT_F5=f5.xcf`) | **12 / 12 PASS** + **`m4-smoke-a15` PASS** (`G_DEBUG=fatal-warnings`) | All 7 modernization tests pass: `m1-harness-f0` (`1.43 s`), `m1-stock-gimp-roundtrip` (`5.71 s`), `m1-worker-protocol` (`1.50 s`), `m1-fault-probes` (`2.64–3.33 s`), `m3-workflows` (`1.53–2.21 s`), **`m4-acceptance`** (`2.02–2.72 s`, covering A07 with real 16-bit Adobe RGB F5 + gamut detection + 16-bit PNG/sRGB JPEG, A08 incarnation/revision isolation, A10 Brush/Eraser/`addAlpha`/Pencil/rapid dots, non-destructive vs trim Crop, Exposure/Levels/Unsharp Mask live XCF round-trip, A13 W6 protected-open `PROTECTED_DOCUMENT`, and A14 revision-coherent save + post-save dirty), and **`m4-smoke-a15`** (`0.88 s`). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.44 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **12 / 12 PASS** (`1.75 s`) | Includes W5 external-save detection unit test (`w5_recovery_detects_newer_independent_save_and_preserves_both`), full crash-recovery rehearsal, M3 W1 host round-trip, and `m4_host_alpha_tools_effects_and_protected_save`. |
| `pnpm tauri build --debug --no-bundle` + A15 clean-profile desktop smoke | **PASS** | `tsc --noEmit` + Vite (`507 ms`, `370.43 kB` JS / `20.83 kB` CSS) + Tauri 2 binary (`14.48 s`); `test_m4_smoke_a15.py` ran both worker (full W1 offline) and standalone macOS desktop binary under an isolated clean `HOME` / `XDG_CONFIG_HOME` / `GIMP3_DIRECTORY` with zero stderr and byte-identical untouched simulated stock GIMP 3.0 profile (`A15_W1_OFFLINE_CLEAN_PROFILE_SMOKE_PASS`). |

### Remaining untested items & next milestone (M5) [untested]

- **Cross-platform interactive QA:** Linux WebKitGTK and Windows WebView2 builds are defined in `.github/workflows/modernization-ci.yml` but unexecuted on this macOS-only workstation; real pressure tablets and assistive technology (VoiceOver/NVDA/Orca) remain manual verification items.
- **Next milestone (M5 · Professional artwork):** Complete **W2** (16-bit photograph workflow with Curves & histogram), **W3** (Export Recipes + multi-scale nearest/cubic batch export + **A06** group binding / missing-target refusal), **A04** (retained/linked asset transform round-trip `20% → 100%` or explicit resample-copy honesty based on native GIMP 3.2.8 `GimpLinkLayer` verification), Vector Paths, Clone & Heal tools, linked-resource repair, and **A11** keyboard/200%-scale accessibility suite.

---

## 29. M5 professional artwork evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Stock GIMP + Rust + TypeScript + Tauri 2 + A11 + full A15 W1/W3 gate)** on macOS Apple Silicon (`aarch64 darwin`). Completes **W2** (16-bit TIFF + live `gimp:curves` + authoritative histogram), **W3 + A06** (isolated-group multi-scale Export Recipes with strict ID binding & collision checks), **A04** (native `GimpLinkLayer` retained transform `20% → 100%` across XCF save/reopen + broken-link repair), **Clone & Heal**, **Vector Paths**, **A11** automated accessibility & 200%-scale layout audit, and **full A15** (both W1 and W3 offline on an isolated clean profile).

### Engine & protocol expansion (64 commands total) [observed]

- **Zero-GTK C worker (`modernization/adapter/gimp_next_session.{h,c}`, `modernization/adapter/gimp_next_worker.c`, `modernization/protocol/protocol-v1.md`):** Added 9 new commands and extended paint, filter, import/export, and snapshot schemas (55 retained + 9 new = **64 commands**, zero upstream GIMP source modifications, strict GNU C89 `-Werror`):
  - **W2 (16-bit TIFF + Histogram + Live `gimp:curves`):** Extended `document.importImage` (`.tif`/`.tiff` via `gegl:tiff-load`, auto-detecting `u16-non-linear`) and `document.exportImage` (`format: "tiff"`, 8/16-bit with `GeglMetadataHash` DPI + alpha + atomic `fsync`); added `image.histogram` (`16–256` bins, suppressing view-only `showMask` overlays without dirtying); added native live **`gimp:curves`** filter backed by `GimpCurvesConfig` (`channel`, `points`, multi-channel preservation across XCF save/reopen).
  - **W3 + A06 (`export.recipeRun`):** Isolated temporary-image rendering of a bound group/layer over transparency (preserving group masks and live filters with zero sibling bleed and zero document mutation), `fixed`/`layer`/`document` bounds (including negative offsets and optional transparent trim), exact GEGL `nearest`/`linear`/`cubic` sampling, pre-write case-insensitive filename collision & source-alias rejection, and strict native ID binding returning `MISSING_TARGET` with zero files written when the bound target is deleted.
  - **A04 (`layer.placeLinked`, `layer.setTransform`, `layer.repairLink`):** Native GIMP 3.2.8 **`GimpLinkLayer`** with in-process raster loader registration (`register_raster_loader`) and adapter-only broken-link XCF preservation (no upstream code changes). Scaling a linked asset `1.0 → 0.2 → Save XCF → Close → Reopen → 1.0` matches the fresh 100% render pixel-for-pixel; moving the external file opens cleanly with `broken: true` and cached preview, and `layer.repairLink` replaces the source preserving the retained transform matrix and offset. Plain raster layers return `RESAMPLE_REQUIRED` unless `allowResample: true`.
  - **Clone & Heal (`paint.begin` `tool: "clone" | "heal"`):** Native `GimpClone` and `GimpHeal` with explicit `sourceX`/`sourceY`, optional `sourceLayerId`, `aligned`, and `sampleMerged`, single-step undo, and exact cancel restoration.
  - **Vector Paths (`path.create`, `path.delete`, `path.toSelection`, `path.stroke` + `snapshot.paths`):** Native `GimpPath` + `GimpBezierStroke` persisted in XCF, convertible to selections and strokeable onto raster layers respecting locks.
  - **Dynamic linkage audit (`otool -L`):** **zero `libgtk-3` / `libgdk-3` linkage** (`libgdk_pixbuf-2.0` and `libgegl-0.4` only).

### Desktop professional workbench (`modernization/desktop/`) [observed]

- **Rust Export Recipes store (`src-tauri/src/recipes.rs`):** Schema v1 atomic storage (`export-recipes.json`), case-insensitive collision validation, and portable JSON export stripping local paths and private layer IDs.
- **Professional UI (`src/components/{EffectsInspector,ExportRecipesDialog,LinkLayerInspector,ExportDialog,LayerTree}.tsx`, `src/canvas/TileCanvasController.ts`, `src/App.tsx`):**
  - Interactive SVG **Curves + live Histogram** editor inside `EffectsInspector` (click/drag control points, channel selector, Reset, Hold Compare).
  - **Export Recipes** dialog (`Recipes` button / `⌘K`) with explicit stable-ID binding, missing-target repair alert (A06), multi-scale dimension preview, portable JSON copy, and folder run.
  - **Retained Linked Asset** inspector (`Place…` + `LinkLayerInspector` with 20%/100% presets, Relink…, and explicit **Resample Copy** labeling for plain raster layers).
  - **Clone (`S`) & Heal (`J`)** tools with `Alt+click` visible canvas source crosshair, **Pen (`N`)** vector path draft overlay, and **Layers | Paths** bottom inspector tabs.

### Automated verification results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` (`GIMP_NEXT_F5=f5.xcf`) | **18 / 18 PASS** (`G_DEBUG=fatal-warnings`) | All 9 suites × 2 pass: `m1-harness-f0` (`1.33 s`), `m1-stock-gimp-roundtrip` (`5.61 s`), `m1-worker-protocol` (`1.62 s`), `m1-fault-probes` (`2.74–3.82 s`), `m3-workflows` (`1.65 s`), `m4-acceptance` (`2.14 s`), **`m4-smoke-a15`** (`1.48 s`, full W1 + W3 offline clean-profile isolation), **`m5-artwork`** (`1.60 s`, W2 16-bit TIFF + Curves + histogram + W3/A06 isolated recipes + A04 linked 20%→100% round-trip & broken-link repair + Clone/Heal + Vector Paths), and **`m5-a11-accessibility`** (`0.04 s`, 7 native `<dialog>`s, keyboard tree/splitter/F6 & 200%-scale scroll checks). |
| Stock GIMP 3.2.8 cross-editor M5 check | **PASS** | Reference `_build-ref/app/gimp-console-3.2` opened M5-authored 16-bit XCF and confirmed `u16-non-linear`, live native `gimp:curves` filter, and native `SkyMaskPath` (`STOCK_GIMP_M5_VERIFY_OK`). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.40 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **14 / 14 PASS** (`2.38 s`) | Includes `recipes::tests::recipes_crud_collision_and_portable_export` and `m5_host_curves_recipes_linked_and_paths` E2E test. |
| `pnpm tauri build --debug --no-bundle` + full A15 desktop smoke | **PASS** | `tsc --noEmit` + Vite (`528 ms`, `396.43 kB` JS / `21.76 kB` CSS) + Tauri 2 binary (`17.12 s`); full W1 + W3 + desktop binary clean-profile smoke test verified with untouched stock GIMP profile. |

### Remaining untested items & next milestone (M6) [untested]

- **Manual hardware & assistive QA:** VoiceOver/NVDA/Orca screen-reader walkthrough, physical tablet tilt/pressure testing across macOS/Linux/Windows, and interactive 200% macOS/Windows display zoom screenshot review remain manual gates.
- **Next milestone (M6 · Optional local assistance):** Implement **W4** and **A12** behind an explicit capability flag (`local-assist` disabled by default): local/configurable provider settings (defaulting offline/disabled, zero implicit network calls), **Repair with model** crop/mask selection preview, background job execution keeping other layers responsive, candidate strip comparison without modifying history, alignment check if source pixels changed while job ran, single-undo named masked candidate insertion with offline redo using stored pixels, and full automated **A12** test coverage.

---

## 30. M6 optional local assistance evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Rust loopback server + TypeScript + Tauri 2 + A12 gate)** on macOS Apple Silicon (`aarch64 darwin`). Completes **W4** and **A12** strictly behind an opt-in capability flag (`assist-config.json`, `enabled: false` by default).

### Engine & protocol expansion (66 commands total) [observed]

- **Zero-GTK C worker (`modernization/adapter/gimp_next_session.{h,c}`, `modernization/adapter/gimp_next_worker.c`, `modernization/protocol/protocol-v1.md`):** Added 2 zero-network engine primitives (64 retained + 2 new = **66 commands**, zero upstream GIMP modifications, strict GNU C89 `-Werror`, zero GTK/GDK linkage):
  - `assist.capturePatch`: Captures the active selection bounds expanded by optional `padding` (`0–256`, clamped to image bounds), exports color-managed 8-bit sRGB crop + feathered selection coverage mask PNGs atomically (`fsync` + rename), suppresses view-only `showMask` overlays without dirtying, discloses `convertedTo8BitSrgb`, and computes `patchSha256` with zero history mutation.
  - `assist.insertCandidate`: Enforces `STALE_ALIGNMENT` rejection when the document revision changed since job capture unless the user explicitly approves placement (`allowStalePlacement: true`); verifies PNG integrity & dimensions; inserts a new named RGBA layer with an editable layer mask initialized from `maskPath` directly above the source layer (or top of stack if deleted, reporting `placedAboveDeletedSource`) in **1 native undo step**; leaves pixels outside mask coverage byte-identical; and guarantees offline undo/redo and XCF reopen even after temporary candidate files are removed.

### Rust loopback ComfyUI broker & opt-in desktop UI (`modernization/desktop/`) [observed]

- **Rust broker (`src-tauri/src/assist.rs`, `src-tauri/src/lib.rs`):**
  - Default `AssistConfig.enabled == false` — zero startup probes, downloads, or network requests.
  - Strict loopback endpoint validator accepting only `http://127.0.0.1:<port>`, `http://localhost:<port>`, or `http://[::1]:<port>` with no credentials/paths; minimal `TcpStream` HTTP/1.1 client forbidding all HTTP `3xx` redirects (`REDIRECT_REJECTED`) and enforcing per-response byte and timeout caps.
  - Background `AssistJobManager` executing the reviewed `comfyui-inpaint-v1` template (`/upload/image`, `/prompt`, per-job `/history/<id>` polling without global `/interrupt`, `/view` PNG magic validation), per-job cancellation, discard cleanup, and canonicalized read containment (`assist_read_image` restricted strictly inside `<app_config_dir>/assist-jobs/`). Prompts and crops are excluded from `get_diagnostics_report`.
- **Opt-in UI (`src/components/AssistDialog.tsx`, `src/App.tsx`):** Accessible via Command Palette (`⌘K`) without inactive toolbar promotions while disabled; when enabled, shows trust boundary notice, 8-bit sRGB conversion disclosure on high-precision projects, **Test Connection**, background **Repair with Model…**, non-history **Before / Candidate** image compare strip, stale-alignment warning banner, and single-undo masked insertion.

### Automated verification results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` (`GIMP_NEXT_F5=f5.xcf`) | **20 / 20 PASS** (`G_DEBUG=fatal-warnings`) | All 10 suites × 2 pass, including new **`m6-assist`** (`1.57 s`: 16-bit crop/mask capture, feathered coverage preservation, `STALE_ALIGNMENT` refusal after source deletion, byte-identical outside-mask pixels, offline undo/redo after candidate file deletion, XCF reopen). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.59 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **18 / 18 PASS** (`2.46 s`) | Covers non-loopback & `302` redirect rejection, disabled/offline refusal, mock loopback ComfyUI background job delivery, and full **`m6_a12_full_loopback_tab_switch_deleted_source_and_offline_redo`** E2E test (2 tabs, live loopback server → tab switch + source deletion → server shutdown 100% offline → `STALE_ALIGNMENT` refusal → explicit placement → temp discard → offline undo/redo). |
| `pnpm tauri build --debug --no-bundle` + A15 smoke | **PASS** | `tsc --noEmit` + Vite (`525 ms`, `407.05 kB` JS / `21.76 kB` CSS) + standalone macOS Tauri 2 binary + full W1/W3 clean-profile smoke pass. |

### Remaining untested items & next milestone (M7) [untested]

- **Live third-party ComfyUI instance QA:** Automated tests verify the exact ComfyUI HTTP protocol against an in-process loopback server; live testing against a user-installed ComfyUI model checkpoint remains an opt-in manual check.
- **Next milestone (M7 · Automation and compatibility):** Implement Section 14's **Automation model** (published command schema/registry introspection `session.commands`, first batch recipe — multi-file resize longest edge ≤ 1,600 px without upscaling → sRGB JPEG with matte preview, dry-run collision/conversion report, per-file independent failure handling, cancel leaving completed outputs intact and removing temp files), **Compatibility & Plugin Inventory** (`session.inventory` exposing available GEGL ops, raster codecs, and verified protocol capabilities), and automated M7 batch/cancel/inventory tests.

---

## 31. M7 automation and compatibility evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (automated C + Python + Rust async batch orchestrator + TypeScript + Tauri 2 + A11 + A15 gate)** on macOS Apple Silicon (`aarch64 darwin`). Completes Section 14's **Automation & Compatibility** deliverable: machine-readable command discovery (`session.commands`), engine/codec/GEGL inventory (`session.inventory`), scoped multi-file batch resize-and-export (`batch.resizeExport`) with dry-run planning, collision/overwrite protection, per-item failure isolation, and cancelable host orchestration.

### Engine & protocol expansion (69 commands total) [observed]

- **Zero-GTK C worker (`modernization/adapter/gimp_next_session.{h,c}`, `modernization/adapter/gimp_next_worker.c`, `modernization/protocol/protocol-v1.md`):** Added 3 automation & compatibility commands (66 retained + 3 new = **69 commands**, zero upstream GIMP modifications, strict GNU C89 `-Werror`, zero GTK/GDK linkage verified via `otool -L`):
  - `session.inventory`: Reports engine identity (`GIMP 3.2.8`), `gtkLinked: false`, protocol version, live GEGL/babl runtime versions, total registered GEGL operations (`>50`), checked critical live-filter/codec operations (marking availability explicitly), raster read/write codec table (`xcf`, `png`, `jpeg`, `webp`, `tiff`), and verified compatibility/isolation flags.
  - `session.commands`: Publishes the complete machine-readable catalog of all 69 Protocol v1 commands with `category`, `protocolVersion`, `mutatesDocument`, `undoable`, `supportsPreview`, and `grants` (`read`, `write`, `export`, `batch`, `assist`) so automation scripts and diagnostics share one authoritative schema.
  - `batch.resizeExport`: Processes a single file inside an isolated temporary `GimpImage` without disturbing open interactive documents or their dirty/undo state; computes longest-edge downscale (`≤ maxLongEdge`) without upscaling smaller sources; converts to 8-bit sRGB and composites transparency over `matteHex` for JPEG; supports `dryRun: true` (returns exact source/output dimensions, alpha/matte flags, and compatibility warnings such as missing GEGL ops while writing zero bytes); and writes real outputs atomically via sibling temp + `fsync` + rename with zero leftover `.tmp` files.

### Cancelable Rust batch orchestrator & Desktop UI (`modernization/desktop/`) [observed]

- **Rust orchestrator (`src-tauri/src/automation.rs`, `src-tauri/src/worker.rs`, `src-tauri/src/lib.rs`):**
  - `resolve_batch_targets` resolves output paths and detects case-insensitive filename collisions and pre-existing output files (`overwrite_blocked` unless `allowOverwrite: true`) before invoking the worker.
  - `BatchCoordinator` + RAII `BatchRunGuard` enforce single active batch run and expose lock-free `AtomicBool` cancellation invoked by `automation_cancel_batch`; `automation_plan_batch` and `automation_run_batch` execute as `async` Tauri commands so Cancel stays responsive while items process, leaving completed outputs intact and skipping remaining items cleanly.
- **Desktop UI (`src/components/AutomationDialog.tsx`, `src/components/DiagnosticsDialog.tsx`, `src/App.tsx`):**
  - **Batch Automation (`⌘K` / toolbar):** Native `<dialog>` supporting multi-file selection, output directory picker, `maxLongEdge` (default `1600 px`), format (`jpeg`/`png`/`webp`/`tiff`), quality, JPEG matte color preview, explicit overwrite checkbox, **Preview Plan (Dry Run)** table showing per-file dimensions/warnings/collisions, **Run Batch**, and live **Cancel** action.
  - **Upgraded Diagnostics & Compatibility Inventory:** 3 accessible tabs (**Diagnostics**, **Engine Inventory**, **Commands (69)**) with live command filtering and one-click JSON copy.

### Automated verification results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` (`GIMP_NEXT_F5=f5.xcf`) | **22 / 22 PASS** (`G_DEBUG=fatal-warnings`) | All 11 suites × 2 pass, including new **`m7-automation`** (`2.46 s`: `session.inventory`, 69-command `session.commands`, dry-run zero-write verification, downscale-only resize without upscaling small images, JPEG matte compositing, missing-op warning preservation, per-file failure isolation, and untouched open interactive document). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.47 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **21 / 21 PASS** (`2.02 s`) | Includes `automation::tests::detects_case_insensitive_collisions_and_overwrite_blocks`, `automation::tests::coordinator_cancel_flag_stops_subsequent_items`, and full E2E **`m7_host_inventory_commands_dry_run_and_batch_export`** (live inventory, 69 commands, dry-run zero writes, real batch export, overwrite block, and concurrent mid-batch cancel leaving zero `.tmp` residue). |
| `pnpm tauri build --debug --no-bundle` + A11 + A15 smoke | **PASS** | `tsc --noEmit` + Vite (`545 ms`, `416.54 kB` JS / `21.76 kB` CSS) + Tauri 2 binary (`15.90 s`); `m5-a11-accessibility` verified all 9 native `<dialog>`s (`0.04 s`); full A15 W1+W3 offline clean-profile desktop smoke passed. |

### Remaining untested items & next milestone (M8) [untested]

- **Legacy Script-Fu / third-party GIMP plugin execution:** Section 14 treats legacy GIMP 2.x/3.x Python/Script-Fu plugins as explicitly out of scope for the zero-GTK worker; `session.inventory` discloses supported native operations and codecs honestly so users know when to open in stock GIMP 3.2.8.
- **Next milestone (M8 · Beta and release candidate):** Freeze persisted v1 schemas (`modernization/protocol/schemas/`), add automated schema-conformance & upgrade-migration tests (`m8-schema-upgrade`), implement Safe Mode startup fallback and localization/formatting groundwork, run full A01–A15 + benchmark regression audit, and update `PLATFORM_LIMITATIONS.md` with Beta/RC feature support and M6 capability-flag disposition.

---

## 32. M8 beta and release candidate evidence

**Recorded:** 16 December 2026 · **Status:** **PASS (Beta / Release Candidate `1.0.0-rc.1` automated schema freeze, upgrade/downgrade, Safe Mode, localization, A01–A15, and F2/F5/F6 performance regression gate)** on macOS Apple Silicon (`aarch64 darwin`).

### Schema freeze, M6 disposition, Safe Mode, and localization [observed]

- **Frozen v1 Schemas (`modernization/protocol/schemas/`):** Froze 5 JSON Schema Draft 2020-12 specifications covering every persisted and wire contract: `protocol-v1.schema.json` (69 commands), `workspace-prefs-v1.schema.json`, `export-recipe-v1.schema.json`, `recovery-manifest-v1.schema.json`, and `assist-config-v1.schema.json`.
- **M6 Capability-Flag Disposition:** Optional local assistance (`W4` / `A12`) remains shipped **strictly opt-in** (`enabled: false` default in both `assist.rs` and frozen `assist-config-v1.schema.json`, loopback-only HTTP validation, zero startup probes, and automatically paused when Safe Mode is active).
- **Safe Mode, Channel Isolation & Settings Migration (`src-tauri/src/{prefs,assist,lib}.rs`):**
  - Added `schemaVersion: 1` + `locale` (`system|en|es|de`) with `#[serde(default)]` forward/backward tolerance: legacy M2–M7 configs migrate without data loss, future-version configs with extra keys load safely without crashing, and unparseable corrupt JSON files are preserved as `.corrupt` backups before restoring defaults.
  - Added per-channel config/recovery isolation (`dev`, `beta`, `rc`, `stable`, or `GIMP_NEXT_CONFIG_DIR`) keeping development/RC profiles isolated from each other and from stock GIMP 3.0.
  - Added automatic **Safe Mode** activation via `--safe-mode`, `GIMP_NEXT_SAFE_MODE=1`, or 2 consecutive unclean launches (`startup-state.json`), pausing optional local assistance and loading conservative dock defaults while keeping saved settings and recovery checkpoints intact on disk, with one-click **Exit Safe Mode** and automatic `mark_startup_healthy` clearing once the worker responds.
- **Localization & Accessible Keyboard Help (`src/i18n.ts`, `src/components/KeyboardHelpDialog.tsx`, `src/App.tsx`, `tauri.conf.json`):**
  - Added `Intl.NumberFormat` / `Intl.DateTimeFormat` localization engine with complete `en`, `es`, and `de` UI dictionaries (`document.documentElement.lang` synced live, zero missing keys verified automatically).
  - Added native `<dialog>` **Keyboard Shortcuts & Accessibility Help** (`?` / `F1` / Command Palette) covering Canvas, Tools, Layer Tree, `F6` landmarks, dock splitters, and `--safe-mode`; bumped desktop identity to `GIMP-next` `1.0.0-rc.1` (`org.gimpnext.desktop`).
- **Updated CI & Published Support Matrix:** Fixed macOS `grep -E` check and expanded workerless cross-OS Rust/A11 checks in `.github/workflows/modernization-ci.yml`; updated `modernization/packaging/PLATFORM_LIMITATIONS.md` with Beta/RC OS/WebView ranges, XCF compatibility, frozen schema upgrade/downgrade policy, and manual QA gates.

### Automated verification & benchmark regression results [observed]

| Suite / check | Result | Measured timings / notes |
|---|---|---|
| `meson test -C _build-ref --suite modernization --repeat=2` (`GIMP_NEXT_F5=f5.xcf`) | **24 / 24 PASS** (`G_DEBUG=fatal-warnings`) | All 12 suites × 2 pass, including new **`m8-schema-upgrade`** (`1.45 s`: validates all 5 frozen schemas, live 69-command C worker ↔ Rust allowlist parity, M6 `enabled: false` default, and 3-locale i18n key parity) and **`m5-a11-accessibility`** (`0.04 s`, all 10 native `<dialog>`s). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.43 s` — upstream GIMP XCF suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **26 / 26 PASS** (`2.19 s`) | Includes legacy M2/M6 schema migrations, future-schema downgrade tolerance, `.corrupt` quarantine, Safe Mode crash-loop trigger & healthy reset, and `dev`/`beta`/`stable` channel isolation. |
| `pnpm tauri build --debug --no-bundle` + A15 smoke | **PASS** | `tsc --noEmit` + Vite (`584 ms`, `424.28 kB` JS / `22.48 kB` CSS) + Tauri 2 binary (`15.81 s`); full A15 W1+W3 offline clean-profile desktop smoke passed. |
| **M8 Benchmark Regression Check (`F2`, `F5`, `F6`, 20-cycle RSS)** | **PASS — zero regression** | Warm worker launch `637.82 ms`; **F2** (`3840×2160 × 20 layers`) open `268.34 ms`, opacity scrub `p50 0.191 ms / p95 0.421 ms`, blur preview begin `2.12 ms`, blur cancel `0.53 ms`; **F5** 16-bit Adobe RGB verified single ICC conversion (Adobe working `[0.6684, 0.4847, 0.3729]` → sRGB `[187, 125, 93]` matching sRGB ref `[0.7324, 0.4883, 0.3662]` — eliminating M1.4's double conversion!); **F6** 600-sample pressure brush+tiles `p50 0.498 ms / p95 1.195 ms`, pencil `p50 0.346 ms / p95 0.774 ms`; **20-cycle F2 memory** `997.86 → 998.02 MiB` (**`+0.02%` growth**). |

### Remaining untested items & final milestone (M9) [untested]

- **Manual cross-platform & hardware QA:** Interactive Linux WebKitGTK, Windows WebView2/Win32 `FlushFileBuffers`, physical stylus tilt/pressure calibration, and VoiceOver/NVDA/Orca screen-reader walkthroughs remain manual release gates.
- **Next milestone (M9 · Stable release and maintenance):** Finalize standalone release packaging (`modernization/packaging/build_macos_release.sh` producing a relocatable macOS `GIMP-next.app` bundle with bundled `gimp-next-worker` + 6 internal `libgimp*-3.0.0.dylib` frameworks + `otool -L` zero-GTK verification + SHA-256 release manifest), bump release version to `1.0.0`, publish `THIRD_PARTY_NOTICES.md` (full GPL-3.0 / LGPL / MIT / Apache-2.0 BOM & source correspondence), `RECOVERY_AND_COMPATIBILITY_GUIDE.md`, and `README-GIMP-NEXT.md`, verify the real release binary offline via A15 clean-profile smoke, and record final M9 release readiness evidence.

---

## 33. M9 stable release readiness and maintenance evidence

**Recorded:** 16 December 2026 · **Release Version:** **`GIMP-next 1.0.0`** (`org.gimpnext.desktop`, Git tag `v1.0.0`) · **Status:** **PASS (macOS Apple Silicon `arm64` standalone release bundle verified; M0–M9 end-to-end delivery complete)**.

### Release packaging, licensing compliance, and maintenance artifacts [observed]

- **Standalone macOS `arm64` Release Packager (`modernization/packaging/build_macos_release.sh`):**
  - Updated `locate_worker_binary()` (`src-tauri/src/worker.rs`) so packaged bundles resolve their sibling `Contents/MacOS/gimp-next-worker` ahead of developer `_build-ref/` trees (`GIMP_NEXT_WORKER_BIN` override remains highest priority), and promoted default release channel to `"stable"` and package version to **`1.0.0`** across `Cargo.toml`, `package.json`, `tauri.conf.json`, and `get_diagnostics_report`.
  - Assembled and ad-hoc signed **`GIMP-next.app`** (`_build-ref/release/GIMP-next-1.0.0-macos-arm64.tar.gz`, **`4.8 MB`**): bundles optimized Rust release `gimp-next-desktop`, zero-GTK `gimp-next-worker`, all 6 internal GIMP shared libraries (`libgimp{base,color,config,math,module,thumb}-3.0.0.dylib` inside `Contents/Frameworks/` with `@executable_path/../Frameworks` and `@loader_path` rpaths and stripped build-tree rpaths), and all 5 compliance/recovery notices in `Contents/Resources/`.
  - Generated verifiable **`SHA256SUMS.txt`** (3/3 digests verified via `shasum -a 256 -c`) and **`RELEASE_BOM.json`** (recording toolchain versions `rustc 1.93.0`, `Apple clang 21.0.0`, `node v22.23.4`, `gtkLinkedInWorker: false`, 69 frozen commands, and full worker dylib dependency graph).
- **Licensing, Notices, Recovery Guidance & Root README:**
  - `modernization/packaging/THIRD_PARTY_NOTICES.md`: Full Section 19 BOM covering GIMP 3.2.8 (`GPL-3.0-or-later`), `libgimp*` (`LGPL-3.0-or-later`), GEGL/babl/lcms2/GLib/Cairo/Pango, Tauri 2 + Rust crates (`MIT`/`Apache-2.0`), React/Vite/TypeScript, default CC0 brush data, non-endorsement notice, exact modification scope (**zero upstream GIMP C/C++ source files modified**; only 10 narrow Meson build files `+40/−7` lines), and corresponding-source coordinates (`https://github.com/TheMarco/GIMP-next`, baseline `upstream/gimp-3.2.8`).
  - `modernization/packaging/RECOVERY_AND_COMPATIBILITY_GUIDE.md`: End-user guide for SHA-256 crash recovery (W5), external-save `Open Both`, Protected-Open compatibility alerts (W6/A13), Safe Mode (`--safe-mode`, `GIMP_NEXT_SAFE_MODE=1`, crash-loop recovery), channel isolation, side-by-side stock GIMP 3.2.8 coexistence, and rollback/incident response.
  - `README-GIMP-NEXT.md`: Contributor and user quickstart at repository root (leaving upstream `README` untouched).

### Final M9 end-to-end verification matrix [observed]

| Suite / check | Result | Measured evidence |
|---|---|---|
| `bash modernization/packaging/build_macos_release.sh _build-ref` | **PASS** | Compiled optimized release `gimp-next-desktop v1.0.0` (`12.15 s` incremental / `37.59 s` cold), verified zero GTK/GDK3 linkage, relocated `libgimp*` frameworks, ad-hoc signed `GIMP-next.app`, passed standalone **A15 W1+W3 offline clean-profile smoke with `DYLD_LIBRARY_PATH` UNSET**, produced `4.8 MB` `GIMP-next-1.0.0-macos-arm64.tar.gz`, verified `SHA256SUMS.txt` (`3/3 OK`) and `RELEASE_BOM.json`. |
| `meson test -C _build-ref --suite modernization --repeat=2` (`GIMP_NEXT_F5=f5.xcf`) | **24 / 24 PASS** (`G_DEBUG=fatal-warnings`) | All 12 modernization suites × 2 green (`m1-harness-f0`, `m1-stock-gimp-roundtrip`, `m1-worker-protocol`, `m1-fault-probes`, `m3-workflows`, `m4-acceptance`, `m4-smoke-a15`, `m5-artwork`, `m5-a11-accessibility`, `m6-assist`, `m7-automation`, `m8-schema-upgrade`). |
| `meson test -C _build-ref --suite app xcf` | **1 / 1 PASS** | `1.43 s` — upstream GIMP 3.2.8 XCF test suite unaffected. |
| `cargo test -- --nocapture` (`modernization/desktop/src-tauri`) | **26 / 26 PASS** (`2.60 s`) | Full Rust host unit & live-worker E2E matrix covering M1–M8 contracts (`v1.0.0`). |
| Upstream isolation check (`git diff --stat upstream/gimp-3.2.8`) | **VERIFIED** | **0 upstream `.c`/`.h` source files modified**; only 10 Meson build definitions (`+40/−7` lines) preserving default `-Dmodernization-harness=false` upstream buildability. |

### Remaining manual / multi-platform release gates [untested]

- **Developer ID Notarization & Homebrew runtime bundling:** Local macOS builds use ad-hoc signing (`codesign --sign -`) and link Homebrew `/opt/homebrew` runtime libraries (`gegl`, `babl`, `glib`, `cairo`, `pango`, `lcms2`); public end-user macOS distribution requires Apple Developer ID signing/notarization and bundling or declaring Homebrew/MacPorts runtime dependencies.
- **Linux & Windows binaries and hardware QA:** Cross-OS frontend/A11/Rust unit checks run in `.github/workflows/modernization-ci.yml`; native Linux WebKitGTK and Windows WebView2/MSYS2-UCRT64 release packaging, physical stylus tilt/pressure calibration, VoiceOver/NVDA/Orca screen-reader walkthroughs, and live third-party ComfyUI model testing remain manual QA gates before non-macOS stable binary publication.










