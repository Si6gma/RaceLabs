# Race lights

Two lamps controlled by Home Assistant react to the F1 23 session RaceLabs is receiving.

## What the lamps show

Highest priority first. When several apply, the highest one shows.

| Moment | Lamps |
|---|---|
| Red flag | Solid red until the next start or session |
| Start lights 1 to 5 | A red blink per light, brighter each time. Lights 1 and 2 use the left lamp only. The fifth stays lit until lights out |
| Lights out | Green for 1.5 s |
| Chequered flag | White, alternating left and right three times |
| Safety car | Amber pulse while deployed |
| Virtual safety car | Dimmer amber pulse while deployed |
| Safety car or VSC ends | Green for 2 s |
| Yellow flag for the player | Yellow while shown, then green for 1.5 s |
| Penalty, or lap invalidated | Short red double pulse |
| Player sets the fastest lap | Purple for 2 s |
| Personal best lap | Green for 2 s |
| Sector completed (not in races) | 1 s of purple (fastest of anyone), green (personal best) or yellow (slower). Out laps, in laps and invalid laps do not count |
| In the garage, or between sessions | Orange at 30% |
| In the pit lane | Soft white |

When nothing applies, the lamps return to how they were before the session. The session counts as over
after 30 seconds without telemetry.

## Setup

Put `HA_TOKEN`, and the light entities if they are not `light.left` and `light.right`, in `.env.lights`.
Compose sets `HA_URL` to port 8123 on the Docker host. The lights stay off unless both the URL and the
token are set.

The Config page switches the lights on and off, sets the brightness and plays a test.

## How it works

- `race_lights.py` turns frames into the state each lamp should have. It does no IO.
- `ha_lights.py` checks that state five times a second and sends changes to Home Assistant. It saves the
  room's lighting as the scene `scene.racelabs_before` when a session starts and restores it afterwards.
  If the backend stops mid-session, the next start restores that scene.
- Each change is sent twice, one second apart, because some lamps are controlled over UDP and can miss a
  command.
- A slow or unreachable Home Assistant does not hold up telemetry. A failure is logged once until a call
  succeeds again.
