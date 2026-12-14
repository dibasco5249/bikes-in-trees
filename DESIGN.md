# Bikes in Trees — design

An unofficial, walkable, 1:1 stylised model of Purdue University's West Lafayette campus. Not affiliated with
or endorsed by Purdue University.

## Campus
- Purdue University, West Lafayette, Indiana.
- Origin (0, 0, 0): the Bell Tower on Memorial Mall, approx. 40.42737 N, 86.91410 W (snapped to the OSM
  footprint at bake time).
- Core bounds (walkable, fully detailed): S 40.4185, W -86.9290, N 40.4385, E -86.9050 (about 2.0 x 2.2 km).
- Terrain: flat at y = 0 in v1 (the core is gently sloped; Slayter Hill is modelled as a local mound).

## Landmarks, most important first (the user's list)
1. Purdue Bell Tower
2. Hovde Hall (of Administration)
3. Purdue Memorial Union (PMU)
4. Stewart Center
5. Engineering Fountain
6. Ross–Ade Stadium
7. Mackey Arena
8. Armstrong Hall of Engineering
9. Wilmeth Active Learning Center (WALC)
10. Loeb Fountain
11. University Hall
12. Elliott Hall of Music
13. Beering Hall of Liberal Arts and Education
14. Lawson Computer Science Building
15. Rawls Hall
16. Hagle Hall
17. France A. Córdova Recreational Sports Center (CoRec)
18. Dudley Hall & Lambertus Hall
19. Lilly Hall of Life Sciences
20. Slayter Center of Performing Arts

## Look and feel (user's words, verbatim)
> "i want you to make the look and feel like how it is in the fall, but also the option to change the look of it
> based on weather conditions like when its snowing"

Reading:
- Default: a crisp mid-October afternoon. Low warm sun, long shadows, high clear sky with a pale gold horizon.
- Palette: brick `#9b4a33` / `#a85a3c` / `#86402d`, limestone trim `#d8cbb0`, slate roof `#4a4e55`, glass
  `#3e5566`; grass `#7d8a3f` (late-season olive), maple `#d2462a`, sugar-maple orange `#e3832b`,
  ash/hickory gold `#e5b53a`, oak russet `#9a5a2a`; paths `#cfc6b6`, asphalt `#4b4b4f`; Purdue-adjacent
  old gold `#c9a15b` used only as a UI accent; sky top `#5b8fd1`, horizon `#f1dfb8`.
- Weather presets the player can switch any time: Fall clear, Fall overcast, Rain, Snow. Snow paints roofs,
  lawns and branches white, thins leaves, falls as flakes and cools the light.
- Time of day: keyframed, from morning through golden hour to night (windows glow at night).

## What the player does
- Walk anywhere on campus (third person).
- Ride a share bike: bikes stand at racks all over campus (as in real life); hop on at any rack, ride, hop off.
  Bikes are generic "share bikes" (no real brand names or logos).

## Signature mechanic: bikes in trees
- Some bikes are already stuck up in trees around campus. Spot them all (counter in the HUD).
- Some bikes at racks are left unlocked. Wheel one up to a tree and hoist it into the branches.

## Devices
- Desktop (mouse + keyboard) and phones (touch joystick, drag-to-look, on-screen buttons).

## Host
- GitHub Pages (free). A GitHub Action bakes OpenStreetMap data and deploys on every push.

## Credits
- Map data © OpenStreetMap contributors (ODbL). three.js (MIT).
