// Practical checks for applying SDK and Kit guidance. Keep each search hit self-contained.
export const FIELD_CHECKS = `
# Dynamic areas: bs-snippet, KitItem and missing floors
An asset snippet mounts a prefab, not raw streamed scenes. Keep spawn, return controls and the spawn floor in the persistent host. Trace the containing zone, support collider owner and required neighbours before selecting sections. A section every zone loads may not support the player. A static scan with unresolved meshes cannot prove support.
Check each platform and SDK separately: at most one scene in a world, zero in a Kit. An early bundle refusal is not a scene inventory or a live client test. Prefer one prefab: the SDK 4.0.48 KitItem first-prefab path sorts paths in ordinal order.
Use unique area IDs, approved assets and a new request ID per switch. Ignore late replies, including A to B to A. Mounted, 100% transfer and isLoaded are not proof: a failed KitItem can set that flag. Check the current instance, not a previous one. Use review_area_evidence if available. See Kit build-a-large-world.

# Landing, clearance, return and reload
Check a unique active marker in this instance. Verify the downward hit belongs to the expected solid, non-trigger floor, with the right position, surface normal, footprint and standing clearance. An ID alone cannot establish solidity. Fail closed if obstructed, expired or unknown. Offer Retry or Return on persistent ground.
After entry check the player's actual ground contact. Probe routes with doors in their real state; passing one sampled corridor or holding a door open does not prove a continuous walk or every edge. Check ramps and seams separately.
Exit seats and verify return to the host before removal. Detach handlers; check element, native root, collider and bundle removal while the host stays active. Reload to a new instance and compare counts. Removal alone does not measure memory. A local choice does not synchronise players. For group travel agree on destination and revision, check each player's floor and test a stalled download and late arrival.

# Spawn at origin or stalled page in Play Mode
Compare the intended marker, the player's actual position and the supporting floor. Check when scene settings are replaced. In one Windows Editor test (Unity 6000.3.21f1, Creator SDK 4.0.48, Ora 0.2.21) the page registered the original marker with Scene.SetSpawnPoint before unity-loaded; otherwise the player reached the origin. Confirm the installed SDK's event order rather than adding a delay.
If Ora stalls at WaitForEndOfFrame in batch mode, retest in the graphical Editor with Game view active. Reading an exported host separately is not a deployed page, headset or multiplayer check.

# Multiplayer: late join and repeated actions
When an action ends in the same visible state, a state change alone cannot signal it. Test the generated page and actual serializer. Check send acceptance separately from receiver effects. Repeat an input with delayed, lost and duplicate messages: the owner changes once, observers see the effect once and a late joiner gets the final state without replay. Check both directions. Label a simulation, a scripted relay peer, two Editors and physical devices separately.

# Room admission, spectator and deadline tests
Room presence is not match participation. Fill all slots and join with one extra player. Keep them in control outside. After a vacancy, an explicit request admits them once without resetting earlier progress. Disconnect every participant with a spectator still present; the match must recover. Reconnect at round end and reject late events from the finished round so the outcome cannot reverse.

# Save and reopen before a milestone
On disposable data, take a valid early route with prerequisites but zero awards. Save, reopen the exact slot and verify position, inventory and a way home. Repeat after a later milestone and across versions. A completed campaign simulation cannot prove an earlier save reloads. Preserve the original on refusal and never overwrite an unresolved load with a blank start.

# Media playback and client activation
A listing, reachable file or successful upload is not playback. Check the target world and generated page revision on each client. Pick an authorised item, verify an advancing playback clock, the native response and a disconnect and rejoin. For each platform report build result, warnings, errors and first error alongside fresh artifact evidence. Keep these separate from what was hosted and what the client activated.

# Near-black vertex color turns white
For Unlit/TextureVertexColor check the installed shader and imported colour stream. In Creator SDK 4.0.48 the shader substitutes white when dot(rgb, rgb) is below 0.01, even on intentionally dark vertices. Compare interpolated RGB before the shader's colour conversion, not the final pixel. Test a known colour on a copy. Do not recolour assets or assume other shaders behave this way.
`;
