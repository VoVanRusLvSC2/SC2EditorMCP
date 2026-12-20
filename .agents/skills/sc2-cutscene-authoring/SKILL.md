---
name: sc2-cutscene-authoring
description: Create or revise native StarCraft II Editor cutscenes with SC2EditorMCP, including Director fades, camera cuts, color cues and custom model materials.
---

# SC2 cutscenes

Read the project authoring protocol and `docs/CUTSCENE_MCP.md` in the active MCP checkout. Check the installed operations with `cutscene.context` before composing.

## Director and transitions

The author's default for a standalone cinematic is a **Fade In from black and Fade Out to black** on the native Director. Use one pair around the whole scene. Leave room to see the action after the opening and before the ending. A seamless loop, a deliberate hard cut or an existing transition into gameplay may call for a different choice.

Use `director.fades` with integer milliseconds. For a 34-second scene, a starting point is `{"op":"director.fades","duration":34000,"fadeIn":800,"fadeOut":1100}`. Match the End Scene marker. Keep both transitions inside the original duration. Inspect existing Fade nodes, active filters, time links and holds before editing. Preserve intentional authored transitions and avoid stacking a duplicate pair.

Verify black at the boundaries, partial opacity within each transition and clear action between them. Check the actual Director camera, including the first and last shot. Recheck the duration after a native save when permitted. A skip should restore control and avoid leaving an opaque overlay.

## Required animation joins and shot lighting

Always blend consecutive performances on the same actor. Keep a continuous base pose under weighted actions such as Talk, or crossfade compatible clips with aligned motion. Never fade two adjacent clips to zero weight at the same instant. Check the last, boundary and first frames of starts, stops and loops, including root motion, feet, face and hands. Preserve Conversation cues and lip sync. Check camera velocity and screen direction across cuts. Avoid interpolating across disconnected portrait sets.

Light every shot deliberately. Set the environment, shape the subject with a key, fill and edge separation as needed, and motivate local lights with visible sources. Ease changes in intensity and check both sides of each cut for exposure jumps, clipped highlights and unreadable faces. Review moving footage at playback speed as well as stills. Record which checks used the MCP preview and which ran in Editor.

## Color and materials

For city and landscape establishing shots, combine a distant panoramic backdrop with a few true 3D foreground or midground objects such as buildings. Stage them at distinct depths for camera parallax. Check the full camera path for exposed building bases, sky seams, repeated silhouettes and occlusion of the subject.

Use `actor.tint` for model color and separate light tracks for illumination. Pass hex or normalized RGB to the operation. For raw SC2 XML, white is 1 on an actor attribute and 255 on a tint curve. Check the neutral state before and after each Glaze or Replacement clip. Use a catalog donor with a verified model sequence. A Fresnel Glaze can approximate a rim. Identify it separately from a native Halo Controller.

Keep live user documents intact. Report MCP preview, Editor observation and game playback independently. A serialized node alone does not demonstrate a visible effect.
