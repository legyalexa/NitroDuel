# Rocket League 1v1 Web Replica

A 3D online multiplayer 1v1 car soccer game built for the browser using Three.js and WebSockets. Create or join a room via a shareable link to duel a friend, or practice solo against an AI bot opponent.

## Features
- **1v1 Online Multiplayer & AI Bots:** Create a private or public 1v1 room (Blue vs. Orange) and share the room code/link. If no second player has joined yet, an AI bot fills the slot automatically and swaps out seamlessly when a challenger joins.
- **Arcade Car Physics:** Drive, drift, boost, jump, and perform mid-air dodge flips to launch the ball into your opponent's goal.
- **Enclosed 3D Arena:** Angled stadium walls and corners keep the ball in constant play, complete with small boost pads and respawning 100% boost orbs.
- **Match Rules & Overtime:** Timed 1v1 matches with kickoff resets after each goal and sudden-death Overtime if tied at 0:00.
- **Dynamic Camera & Audio:** Switch smoothly between third-person Chase Cam and Ball Cam, backed by Web Audio API sound effects.

## Controls

| Action | Keys / Mouse |
| :--- | :--- |
| **Drive & Steer** | `W` `A` `S` `D` |
| **Jump / Dodge Flip** | `RMB` (Right Mouse Button) / `Space` |
| **Nitro Boost** | `LMB` (Left Mouse Button) / `Shift` |
| **Drift / Powerslide** | `E` / `Ctrl` |
| **Toggle Ball Cam** | `Tab` / `F`[cite: 1] |

## Tech Stack
- **Frontend:** Three.js (3D rendering), HTML5/CSS3 HUD, Web Audio API
- **Backend / Networking:** Node.js + WebSockets for real-time car, ball, and score synchronization
