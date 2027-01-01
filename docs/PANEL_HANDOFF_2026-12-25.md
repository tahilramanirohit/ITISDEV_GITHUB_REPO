# PicklePro handoff: panel revisions

Updated January 1, 2027. This covers everything changed and added since the panel's comments, and how close the app now is to them. It describes branch `2027`. Update 25 (club players can correct videos) has to be run in Supabase before the version that uses it goes live.

## How close we are

The panel's five comments break down into 12 separate asks. **All 12 are in the app. 10 are fully built, and 2 are built but not proven yet, because they depend on how accurate the video analysis is.**

What's missing now is mostly proof, not features: testing on real phones, testing the video against real footage, and updating the paper.

| Panel's comment | Status | What the app does now |
|---|---|---|
| 1. Immediate feedback after games and practice | Built | A takeaway and up to three drills appear as soon as a game is saved, or when a club game's score is confirmed. |
| 1. Connect it to the video analysis | Built, not proven | Video findings join the feedback when the analysis finishes. The results haven't been checked against real footage. |
| 1. A buddy can correct the video results | Built | Anyone who played in a club game, or was tagged in any other game, can fix the selected player, a shot, or where a rally ends. It counts once the player accepts it. |
| 2. Separate practice and competition in goals, insights and recommendations | Built | Every session is one or the other. Goals, skill levels, feedback and Progress are kept apart. |
| 3. Self-rating only at onboarding | Built | Players rate themselves once, when they join. After that it's locked in the app and in the database. |
| 3. Make the most of the vision technology and community features | Built, not proven | Ratings from other players replaced self-rating. Video is used wherever a clip exists, but its accuracy is still untested. |
| 4a. Community of players | Built | Clubs with members, admins, events, and an open or private setting. |
| 4b. Friendly competitions inside a community | Built | Leveling games, round robins and ladder nights. |
| 4c. Friendly competitions with other communities | Built | Club against club, with the result shown on both clubs' pages. |
| 5a. Buddy engagement and feedback | Built | Partners and opponents can rate each other after a game they both played in. |
| 5b. Regular feedback | Built | Feedback after every game, games this week and the week streak on Home, and trends in Progress. |
| 5c. Queuing and pairing | Built | A live queue that pairs by level, format, and practice or competition. A queuemaster can change anything. |

The panel also mentioned feedback "during a game". PicklePro gives it right after play, not live. The paper already says so on pages 98 and 103, so be ready to explain it.

## What we changed

| Before | Now |
|---|---|
| Players rated up to ten of their own skills after every game | No self-rating after a game. Skill levels come from the people they played with. |
| Feedback waited until the player rated at least three skills | Feedback shows as soon as the game is saved |
| Starting skill ratings could be edited any time | Locked after onboarding. The overall level, such as Beginner or Intermediate, can still change. |
| One shared list of goals | Separate goals for practice and competition |
| Only partners could rate a game | Partners and opponents can |
| A wrong video result could only be commented on | It can be corrected, and the player accepts or declines the fix. Players from a club game can do this without being tagged, unless the video's owner turns that off. |
| "This is me" in a video was saved on one phone | Saved to the account |
| Players tab | Community tab, with clubs first, then partners, Find and Shared |
| Game page with separate tabs | One takeaway, the score, then drills to tick off |
| Progress page with many cards | A one-sentence summary, a dated chart, and the skills that moved |
| Accounts that had sessions could not be deleted | They can be deleted |

Home keeps its design. We tried three completely new looks on December 25 and kept the current one.

## What we added

### Clubs
- A searchable list of clubs, plus a club code
- Open clubs let people join right away. In private clubs, an admin has to accept each person, even if they have the code.
- The creator and admins can edit the name and photo, and accept members. Only the creator chooses admins.

### Events
- Date, time, place, number of courts, and an optional player limit
- Invitations for members, and a guest link for people outside the club
- A waitlist that moves up by itself when someone cancels

### The queue
- Players check in and choose practice or competition, singles or doubles
- PicklePro suggests the next game. Whoever has waited longest always plays, with the closest levels available.
- An event can have several queuemasters, and they can also play. They can reorder the line, swap players, rest or remove someone, move a game to another court, and switch between singles and doubles.
- One side enters the score and the other confirms it. The game is then saved for every player.

### Friendly competitions
- **Leveling games:** results suggest level changes, which an admin accepts or declines
- **Round robin:** sign-up, a suggested schedule, and standings
- **Ladder night:** winners move up and losers move down, with a new partner each round or the same partner all night. The final order updates the club ladder.
- **Club against club:** one club invites and the other accepts. Each club picks its players, and PicklePro pairs similar levels.

### Automatic feedback
Feedback now uses other players' ratings, video, scores, goals and starting levels. Effort is estimated from the points played. The only thing left to enter about a game is soreness, which is one optional tap.

### Database

Eight updates. 18 to 24 are on the live database; 25 still has to be run. The number of tables went from 24 to 37, and club photos added a third storage bucket.

| Update | What it added |
|---|---|
| 18 | Practice and competition tracks, and goals for each |
| 19 | Opponents can rate, and video corrections |
| 20 | Clubs, the queue, courts and confirmed scores |
| 21 | Deleting accounts that have sessions |
| 22 | Leveling games and round robins |
| 23 | Finding clubs, events, invitations, the waitlist, several queuemasters, and club photos |
| 24 | Club against club, ladder nights, and locked starting ratings |
| 25 | Players from a club game can watch and correct its video, with a switch for the owner |

New tables: `player_goals`, `analysis_corrections`, `communities`, `community_members`, `community_sessions`, `queue_entries`, `pairings`, `pairing_players`, `competitions`, `competition_entries`, `event_queuemasters`, `event_people`, `club_ladder`.

## What still needs work

1. **Video accuracy is untested.** Shots, rallies and errors are estimates that nobody has checked against labeled footage. This is the biggest gap, since the panel asked us to make the most of the vision technology.
2. **Video needs our computer on.** Clips wait until the analysis computer is running. Feedback from ratings and scores works without it.
3. **No test on real phones yet.** Club matches and ladder nights were only tried with sample players on a test database. Uploading a club photo to the live site is also untested. Use the checklist in `docs/TWO_PHONE_TEST.md`.
4. **No phone notifications.** Players have to keep the queue page open to see when their court is ready.
5. **Existing clubs became private** with update 23. An admin has to switch a club to Open if anyone should be able to join.

## What to fix in the paper

The app has moved ahead of the paper in these places. Page numbers are from `CAP1 Paper.pdf`.

| Page | What it says | What to change |
|---|---|---|
| 98 | "adds a Journal entry" appears twice in a row | Remove the repeat |
| 99 | Rate & plan uses Journal answers | It uses other players' ratings, video, scores, goals and starting levels |
| 100 | Players join a queue, are paired, and get a court | Add events, the waitlist and queuemasters |
| 101, 112 | Progress has Games, Practice and All views | It now has Competition and Practice |
| 102, 108 | A partner corrects the video and the player asks for reanalysis | Partners and opponents from a club game, or tagged in any other game, can suggest a fix, and it counts once the player accepts |
| 106, 112 | Session Detail has Video, Rate & plan, Players and Journal | It opens on the feedback, with Players, Video and Journal below |
| 108 | Uses the player's answers and reported effort | No questions after a game. Effort is estimated from the points, and soreness is optional. |
| 110 | 24 tables and two storage buckets | 37 tables and three buckets |
| 111 | Table 5.10.2 | Add the tables listed above, and club photos |
| 112 | The Log screen offers "Rate my own game" | Removed. Players choose practice or competition and save. |
| 113 | Players and shared views | This is now the Community tab |
| 113 | Figures 5.11.1 to 5.11.15 | Take new screenshots |

## How it was checked

- 407 app tests pass, along with the type check, the build and the database tests
- Clubs, the queue, a full club match and a ladder night were each played through as admin, queuemaster and member, with sample players, at phone size
- The live site loads with no errors, and its code has the new features

## Next steps

1. Do the two-phone test
2. Open up any existing club that should let anyone join
3. Update the paper using the table above
4. Record a few real games, label the shots by hand, and compare them with the video results. This is what moves the two "not proven" items to "built".
5. Run one real club night with the queue

## For the next developer

- Work on branch `2027`. The app is in `Pickleball Performance Dashboard/`, and database updates are in `supabase/scripts/`.
- Pushing to GitHub does not update the live site. Deploy from the app folder with `vercel --prod`.
- Run a new database update in Supabase before deploying the version that needs it.
- Setup steps are in `docs/SUPABASE_SETUP.md` and `docs/NEW_COMPUTER_SETUP.md`.
- To rebuild the web version of this page, run `python3 docs/build_handoff_page.py`.
