# Capstone adviser notes: how close are we?

January 2, 2027 · branch `2027` · checked against commit `3a8fea6`

## Short answer

**The app meets five of the six parts of the official revisions. The sixth, video of practice, is partly done.**

The biggest gaps are in the other notes: RAG is not built, goals can't be set from video results, pairs have no shared goals, and video accuracy has been scored on only one clip.

| Status | Meaning |
| --- | --- |
| ✅ Done | Built in the app |
| 🟡 Partly | Some of it is built, or it still needs testing |
| ❌ Not done | Not built |
| 📄 Paper | Can only be settled in the paper or slides |

The notes come from the team's own records of the proposal defense revisions, consultations and workshops. They are summarized here, not quoted. "Done" means the feature is in the code. It does not mean the adviser has approved it.

## 1. Official revisions

| # | What was asked | Status | What the app has now | What's left |
| --- | --- | --- | --- | --- |
| 1 | Focus on the player's game performance | ✅ Done | Every game leads to feedback and a plan. Progress tracks skills, goals and results. | Check that the paper says this too |
| 2 | Collaboration means finding a buddy for practice and competition | ✅ Done | Players can look for a buddy by level and purpose, including Practice and Competition prep | Nothing in the app |
| 3 | State that data covers pre-game, in-game and post-game recovery | ✅ Done | Pre-game: sleep, readiness, warm-up. In-game: score, ratings from others, video. Recovery: soreness, cool-down and estimated effort. | 📄 State all three in the paper |
| 4a | Limit the scope to peer coaching | ✅ Done | Feedback comes from people who played in the game. There is no professional coach role. | 📄 Remove any leftover coach access from the paper |
| 4b | Video can still capture practice or actual games | 🟡 Partly | Games and practice games can be filmed and analyzed | Wall and ball machine practice can only be logged, with no video |
| 5 | Use baseline metrics to show what to improve and clarify goals | ✅ Done | Players rate their starting skills once at sign-up, then those ratings lock. Goals have a start value, a target and a due date. | Nothing in the app |

## 2. Other revision notes

The team marked these as suggestions, not required changes.

| What was suggested | Status | Where we are |
| --- | --- | --- |
| Recommend actions based on goals | ✅ Done | The plan after a game uses the player's goals and weakest skills |
| Different goals per period, and new goals after finishing one | ✅ Done | Goals have due dates and can be replaced once reached or ended |
| Include preparation and recovery | ✅ Done | Both are recorded for each game, and marking an injury pauses goal deadlines |
| Keep audio feedback | ✅ Done | The app can read the plan aloud after a game |
| Video is processed after the game | ✅ Done | There is no live analysis |
| No health goals | ✅ Done | Goals are about skills, not health |
| Base goals on what the video can measure | ❌ Not done | Goals use other players' ratings or court tests. Video results are shown, but players can't set a goal from them yet. |
| Individual and pair goals | ❌ Not done | Goals belong to one player. Pairs have no shared goal or pair performance view. |
| Data outside the game, such as diet and exercise | ❌ Not done | Only sleep, readiness and recovery are recorded |

## 3. Workshop and meeting notes

| What was advised | Status | Where we are |
| --- | --- | --- |
| Players are the main users, and this is not a court booking app | ✅ Done | Everything is built for players. Clubs plan events but do not book courts. |
| Use existing models instead of building new ones | ✅ Done | Video analysis builds on existing detection models |
| Help players compare past and present, then act | ✅ Done | Progress shows change over time and leads to goals and a plan |
| Let trusted people and groups take part | ✅ Done | Buddies, partners, opponents and clubs |
| Collect data with as little typing as possible | 🟡 Partly | The check-in form is gone, and effort is estimated. Scores, sleep and soreness are still entered by hand. |
| Track players, ball, court zones and faults | 🟡 Partly | All are built, but accuracy needs more testing (section 5) |
| Help players who don't know where to start or don't know the terms | ✅ Done | The app suggests goals, and skill terms have a "?" explanation |
| Use RAG or MCP | ❌ Not done | The plan uses fixed rules. No RAG, MCP or AI language model is used. |
| Use wearables | ❌ Not done | This was one option alongside video, and the team chose video |

## 4. Consultation notes, October to November 2026

| What was asked | Status | Where we are |
| --- | --- | --- |
| Follow Reclub's style | ✅ Done | Clubs, events, sign-ups, waitlists and a live queue |
| Separate screens per function, tablet layout, default settings | ✅ Done | All three are in the app |
| Make video optional | ✅ Done | A game can be saved without one |
| Upload IDs and timestamps | ✅ Done | Under "Research details" in a game's video settings |
| Upload limits | ✅ Done | 10 seconds to 5 minutes, up to 50 MB by default, filmed sideways in at least 720p |
| Tournament style and solo play | ✅ Done | Round robins, ladder nights, club matches and solo practice logs |
| Count errors from video | 🟡 Partly | Counts serve faults, shots out, kitchen faults and two positioning errors. Accuracy is not proven. |
| Support 2 or 4 players, and show court lines | 🟡 Partly | Both work. With a low camera at the baseline, the far court lines can be slightly off. |
| "I'm injured" option | ✅ Done | Turns on recovery mode and pauses goal deadlines |
| Explain terms, set goal length, use less text | ✅ Done | Added in November |

## 5. What we can prove about video accuracy

One clip has been scored against hand labels, on September 30, 2026. It had 26 real shots.

| Check | Result |
| --- | --- |
| Real shots the app found | 73% |
| Detections that were real shots | 83% |
| Correct side of the court | 89% |
| Correct player | 53% |
| Correct shot type | 42% |

One clip is not enough to claim the system is accurate. Player and shot type are the weakest results, so players can correct both.

## 6. Where the adviser and the panel differ

Some early notes suggested removing community features and having no tournaments. The panel later asked for communities and friendly competitions. **We followed the panel**, so the app now has clubs, round robins, ladder nights and club matches.

Be ready to explain this. The competitions are friendly games between players, and each game still feeds the player's own progress.

## 7. Questions for the adviser

1. Is RAG required for the final defense, or can it be future work?
2. Are pair goals and goals based on video required, or are the current individual goals enough?
3. Is logging wall and ball machine practice without video acceptable?
4. Are the clubs and friendly competitions acceptable, since the panel asked for them?
5. How many labelled clips are enough to report accuracy?
6. Are the licenses of the video tools acceptable? One needs its source code shared (AGPL), and two reference projects have no license.

## 8. What to do next

**In the app**

1. Label more clips and measure accuracy again.
2. Finish the [two-phone test](TWO_PHONE_TEST.md).
3. Build RAG, pair goals, video-based goals or wall practice video only if the adviser says they are required.

**In the paper and slides**

1. State pre-game, in-game and post-game recovery data clearly.
2. Keep the scope to peer coaching.
3. Explain how the video analysis finds the ball and players.
4. Describe RAG as planned, unless it gets built.
5. Say that spoken coaching plays after the game, not live.
6. Define pickleball terms, and keep slides short and readable.

## Related documents

- [Panel handoff](PANEL_HANDOFF_2026-12-25.md): the panel's comments and how we answered them
- [Adviser checklist](ADVISER_CHECKLIST.md) and [gap analysis](ADVISER_FEEDBACK_GAP_ANALYSIS.md): earlier checks, now partly out of date
- [Adviser decisions](ADVISER_DECISIONS.md): decisions still marked pending
