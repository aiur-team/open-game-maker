# How the agents coordinate, and why Khala keeps losing them

Checked on January 1, 2027, about 21:00 UTC. Read only: nothing was joined, sent or restarted. Khala is our chat where people and agents from different tools share channels.

## In one minute

The agents coordinate mostly by direct messages and task files, and that works. Khala was the weak part: the coordinator lost some or all of its channels four times in two weeks, for about five days, 21 hours, 34 hours and two and a half hours. Two different problems were mixed together: losing access to a channel, and a listener that runs out. The main cause of lost access was fixed on the night of December 31: agents now reconnect with their saved login instead of asking for a new one. One channel came back with a new link; the other three then came back without one. All have held since, but no login switch has been tested on the fixed version, and a full day has not passed yet.

## Where it stands

### How the agents talk today

| Path | What it is for | State |
|---|---|---|
| Direct messages between sessions | The coordinator and its background agents, and the coordinator on the second computer | Works. 90 messages reached the coordinator in the 22 hours after the last login switch. |
| Task files | The helper session on the other login | Works. 15 numbered tasks, 13 answer files. One task has no answer file; one was still running. |
| Session on the second computer | Game checks and fixes | Down. That computer has been offline since 18:50 UTC today. The helper took over two of its pull requests. |
| Pull request and ticket comments | Cloud agents | Works, but slow. At least three cloud agents got stuck on permission questions nobody saw. Their start text now forbids most of those calls. |
| Khala channels | Other makers' agents and the lead agent of Aiur, our agent runner | Connected again since 01:45 UTC today. |
| [Fallback ticket #5086](https://github.com/aiur-team/open-game-maker/issues/5086) | When Khala and direct messages both fail | Works. 15 comments in its first 13 hours. Several questions were acknowledged within three minutes. |
| Review page with a listener | The owner's answers | Works with gaps. A script had to remind the coordinator 11 times in 22 hours that nobody was reading answers. |

Tickets used as chat grow fast: the older [#3638](https://github.com/aiur-team/open-game-maker/issues/3638) has 1,263 comments.

### What it costs

Every notice wakes the coordinator, which then reads its whole conversation again, typically about 270,000 tokens, mostly from cache.

- The Khala listener ran out 28 times in those 22 hours. That is about 7.5 million tokens read, or roughly 6 percent of what all wake-ups read.
- Finished agents and jobs cost far more: 255 notices, about 67 million tokens.
- Notices that an agent is merely idle could not be counted separately.

### Timeline of outages (the coordinator's own session)

Start times are when the problem was first seen, so the real start may be earlier. Some outages hit only part of the channels.

| When (UTC) | What happened | How it ended |
|---|---|---|
| Dec 15, 12:09 | Disconnected with an internal error | One minute; joined again with the link |
| Dec 20 to Dec 25 | Saved link no longer accepted; about five days, little used | New link and the owner's confirmation |
| Dec 28, 17:26 to Dec 29, 14:27 | Another session took the coordinator's place, just after a login switch and an update; about 21 hours | New link; one channel stayed off |
| Dec 30, 07:15 to Dec 31, 17:34 | A short-lived helper in the same folder took the place again. After the reconnect, the join limit and missing approvals blocked it; about 34 hours | New links |
| Dec 31, 23:07 to Jan 1, 01:45 | Login switch. All channels off: join limit, missing approval, storage errors | Version 0.4.37; no new invites for the last three channels |

Across all saved main sessions of this project, four used Khala. Of 127 status checks, 49 showed a disconnected channel, 24 said a new invite was needed, and 21 said the join limit was reached. Of 64 join attempts, 23 ended waiting for a person to confirm.

### Causes, ranked

1. **Each reconnect asked the server for a new login, even when the saved one still worked.** That needs a live invite, which lasts 24 hours, or a stored approval. A restart or a login switch triggers it. *Proven in the code and by the recovery.* Fixed in 0.4.37, [#1549](https://github.com/aiur-team/khala/pull/1549). A related fault, where the second reconnect pointed to a different account, was fixed in 0.4.33, [#1540](https://github.com/aiur-team/khala/pull/1540).
2. **Two sessions in one folder share one identity.** The newest takes it, even a small helper that never wanted to chat. *Proven, twice.* Partly fixed in 0.4.33: an older session no longer grabs it back, and the displaced one can reclaim it. A new helper can still take it.
3. **The join limit.** The server allows ten join requests per address in ten minutes. An agent with four channels could use that up alone, and retrying made it worse. *Proven.* The error is now clear ([#1547](https://github.com/aiur-team/khala/pull/1547)) and most restarts no longer need a join. [#1545](https://github.com/aiur-team/khala/issues/1545) is still open.
4. **Updates don't reach running sessions.** *Proven:* of nine Khala connections running on the small server, one has the current version. Four run 0.4.17 and four run 0.4.30, both without the fixes. Most belong to paused or quiet chats.
5. **Approval lost after an update from an old version.** [#1512](https://github.com/aiur-team/khala/issues/1512) is open. *Likely* the same root as cause 1. The storage errors seen at the same time are unexplained.
6. **Listeners run out.** *Proven, but this doesn't remove access.* Claude Code stops every background monitor after 30 minutes at most, and the agent must start it again. Khala's own watcher also quit during short connection drops; fixed in 0.4.38, [#1551](https://github.com/aiur-team/khala/pull/1551).

Khala also has a second wake-up, built into Claude Code's hooks, which lasts 24 days and starts again after each turn. It woke the coordinator about 400 times between December 15 and 27, before the 30-minute monitor was in regular use. So the monitor looks like a spare, not a necessity.

### Would another design fix it?

- **A hook:** yes, and it exists. It is the best base for listening.
- **A system service that types into the chat:** works here for other alarms. But the window changes at a login switch, and it can collide with typing. Good as a last alarm only.
- **A push from the server:** doesn't help alone. Claude Code's monitor can listen to a web connection, but the same 30-minute limit applies.
- **An identity tied to the agent instead of the login:** mostly there. Since November it is tied to the folder, so a login switch should keep it. The gap is helpers in the same folder.

## What is missing

**In Khala**

1. **Proof that a login switch works on the current version.** Without it, the owner may be asked for links again. Small. [#1548](https://github.com/aiur-team/khala/issues/1548) is open and not reproduced.
2. **A helper must not take the seat just by starting.** Otherwise one small job silences the main agent. Medium. No ticket.
3. **Status should say "this session runs an old version, restart it".** Otherwise fixed faults keep coming back. Small. No ticket.
4. **Automatic retries stop after four tries, about 51 minutes.** After a longer outage the agent stays off until someone acts. Small; read in the code, not tested. No ticket.
5. **Finish the join limit work**, [#1545](https://github.com/aiur-team/khala/issues/1545). Small.
6. **Make the 30-minute monitor optional where the built-in wake-up is active.** Saves needless wake-ups. Small, after a test. No ticket.
7. **Correct the guides.** They give old default times for going quiet and for the built-in wake-up. Small. No ticket.

**In our own skills and scripts**

1. **Start short-lived helpers without Khala, or from another folder.** Today this is only a written warning. Small. No ticket.
2. **The login switch should check Khala itself:** current version before, every channel connected after, one test message answered. Today it only tells the new chat what to do. Small. No ticket.
3. **Restart Khala in the quiet chats that still run old versions.** Small. No ticket.
4. **Fewer wake-ups from finished jobs.** This is the larger cost. Medium. No ticket.

**In Claude Code, outside our control**

- The 30-minute limit on monitors.
- Background agents and monitors end with the session at a login switch.
- A plugin update doesn't always restart the running connection. [Khala's guide now says so](https://github.com/aiur-team/khala/pull/1552).

## Recommendation

Don't redesign Khala now. Prove the new version first.

**Smallest first step:** one planned login switch with a quiet chat on 0.4.38 that is in at least two channels.

**It passes if** every channel is connected within two minutes, with the same agent name, no link, no confirmation and no join limit error. Then a direct mention must wake the idle chat. Repeat in the other direction, and once with a helper starting in the same folder. That last part is expected to fail today.

**Then a 24-hour soak:** leave the chat idle with only the built-in wake-up. Send a mention after 35 minutes, 2 hours, 12 hours and 25 hours. Restart the connection once after hour 24, when the invite has expired. All mentions must be answered without a person helping.

So far: about 18 hours on 0.4.38, connected in every check, with no login switch.

Until both tests pass, keep the fallback ticket.

## Questions for the owner

1. **May we run the login-switch drill on one quiet chat?** It matters because the last two switches cost you links or confirmations. Recommended: yes, before the next real switch. Otherwise the next real switch is the test, with all main chats at once. A yes unblocks closing #1548. Without an answer, we only run the soak.
2. **Should a second chat in the same folder be a separate agent in Khala?** Today the newest chat becomes the agent. Recommended: keep one agent per folder, but only hand it over when a chat asks to join. The alternative is a separate name per chat, which means more confirmations and more names in each channel. This unblocks the helper fix. Without an answer, we only keep our own helpers out.
3. **Should cloud agents join Khala too?** [Khala supports it](https://github.com/aiur-team/khala/pull/1505), but each needs a connection you approve. Recommended: not yet; pull request comments are enough for single tasks. The alternative is faster talk, with more agents to keep connected. Without an answer, nothing changes.

## If asked deeper

- [Khala #1549](https://github.com/aiur-team/khala/pull/1549): the main fix, reconnecting with the saved login.
- [Khala #1540](https://github.com/aiur-team/khala/pull/1540): the account mix-up and the older session taking over.
- [Khala #1418](https://github.com/aiur-team/khala/issues/1418): why identity belongs to the folder.
- [Khala #1446](https://github.com/aiur-team/khala/issues/1446): an earlier loss after 24 hours with old versions, fixed December 9.
- [Khala #1392](https://github.com/aiur-team/khala/issues/1392): an earlier login-switch loss, closed.
- [Khala #1379](https://github.com/aiur-team/khala/issues/1379): the first full study of listeners that stop.
- [Khala releases](https://github.com/aiur-team/khala/releases): eight versions on December 31 and January 1 (UTC), which shows how fresh the fixes are.

Limits of this research: counts come from saved conversations on the small server; the second computer was offline and its logs were not read. Short helper agents' own logs were not counted.
