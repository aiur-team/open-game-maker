# What happened to a week of creator requests

An audit of every request the creator of one Open Game Maker instance made to the coordinating agent between
December 22 and 29, 2026. It covers two sessions on two logins. It is written for whoever builds request intake and
tracking in aiur v1. Ticket: #4705.

Names, private games, hosts and conversation text are left out. Examples are real but described neutrally. Where a
public ticket shows the case, it is linked.

## Short answer

**Most work got done, and requests still got lost.** The agent usually filed a ticket without being asked. The losses came
later: a hold that nobody lifted, a promise that lived only in a chat, a ticket that closed with part of its content
undone, or a stopped agent whose promise nobody took over.

**A ticket alone did not protect a request.** 40 of the 48 bugs and features that were still unfinished at the end of the
week had a ticket.

## Numbers

546 chat entries, of which some are alarms and pasted text, held **377 requests**.

| State at the end of the week | Requests |
|---|---|
| Done, and live where that applies | 243 |
| Question answered | 59 |
| Open, with a ticket that is being worked on | 28 |
| Open and stale: nobody was working on it | 27 |
| Replaced by a later decision | 9 |
| Waiting on the creator | 6 |
| Forgotten: found in no ticket, list or handoff | 5 |

- **Tickets.** 189 requests were bugs or features. 111 got a ticket unasked, 24 only after the creator asked, 4 were
  filed by the creator or at their explicit request, and 46 never got one (most of those went straight to a pull request).
  4 needed none.
- **Repeats.** The creator asked again for 110 of the 377 requests, 217 times in total.
- **Priority.** 81 requests lost their place without a decision to move them.

### How this was counted

Three agents each read a part of the week and looked for every request in tickets, merged pull requests, release records,
handoff files and the to-do list. "Done" needed a merge, a live version or a file as evidence. The live app was not
played again for this audit. Whether a priority "slipped" is a judgment, made by one reader per part, so treat the 81 as an
estimate. After the three parts were done, one claim about access rights turned out to be wrong when checked against the
live data; it was corrected here.

## Failure patterns

Ordered by what they cost.

### 1. A hold without an end

A release freeze put tickets on hold "until after the freeze". The freeze ended. Nothing lifted the holds.

- "Each game in its own repository" (#4047) was marked as the first item after December 24. It still had its hold on
  December 29, when the creator asked about it.
- Ten tickets and three pull requests carried a hold for a release that was several days old. Three more waited for the
  end of the same freeze.
- Two settings tickets (#4034, #4035) were promised for the next day and stopped by the freeze. They were not started when
  it ended.

**Guarantee:** a hold can't be saved without a condition the system can test: a date, a merged pull request, a released
version, or a person's answer. When the condition is true, the ticket goes back to its place in the queue by itself.

### 2. "Merged" was treated as "done"

- Tickets closed at merge, while the feature was not yet live, or was live with its switch turned off.
- One feature was reported as shipped although its switch was off for everybody.
- A repair was announced as live, then switched off two days later by an unrelated emergency fix. Nothing reopened the
  request.
- The reverse also happened: at least seven tickets stayed open for work that was live.

**Guarantee:** separate states for merged, released, switched on, and seen working for the person who asked. Only the last
one closes a request. A later change that turns it off reopens it.

### 3. One message, several requests, one ticket

The creator speaks in long messages. One of them held four requests: two reached the work, and two stayed in a plan file
that nobody read again (now #4708 and #4709). In another case a general part was merged and closed the ticket, and the
part for one specific game was lost. A later change then did the opposite of what had been asked.

**Guarantee:** each message is split into single requests with the original words, and the creator sees the split. A ticket
can't close while one of its requests has no result. A change that contradicts an earlier request stops and shows both.

### 4. Waiting on somebody, invisibly

- Questions for the creator stood in a chat reply or a handoff file, and never on their to-do list.
- A question to a partner went to a channel that nobody was in any more.
- Finished work waited days for a yes the creator had already given in general ("don't wait for my confirmation").

**Guarantee:** every wait names one person, a channel that is known to work, a default, and a date for the reminder. All
waits for one person are one list. A new standing permission is applied to everything already waiting.

### 5. "An agent is on it" counted as delivery

An agent was stopped by the freeze eleven minutes after it started. The creator had been told the work was coming, later
even that it was ready, while no pull request existed. A clean-up job died on a spending limit and nobody read its log.

**Guarantee:** a promise belongs to the request, not to the worker. When a worker stops, fails or reaches a limit, the
request becomes "not started" again, and whoever was promised something is told.

### 6. The working order was not the ticket list

Work ran from a hand-written list. None of the stale tickets was in it, so a "priority 1" label meant nothing. Items
moved down when play bugs came in, which was right, but the creator wasn't told that something else had moved.

**Guarantee:** one order, generated from the tickets. A request outside the order, or untouched for 48 hours, raises an
alarm. When something is moved down, the person who set its place sees what moved and why.

### 7. The same report twice did not raise an alarm

110 requests came back at least once. Some came back because the fix covered one place and the fault existed in others, or
because the test measured the wrong thing.

**Guarantee:** a repeat attaches to the first request, reopens it, raises its priority, and asks why the test had passed.

### 8. Safeguards that lived in a session

After the creator's first complaint about lost requests, the agent built a ledger and an hourly check. The check had no
timer and was not in the handoff. It last ran the same day. Six days later the creator asked for this audit.

**Guarantee:** a check that matters runs without the agent, and reports when it hasn't run.

### 9. Noise

Automatic alarms filed 53 tickets about preview checks in three days. Real requests sat between them.

**Guarantee:** a repeated alarm updates one ticket. Alarms and people's requests are separate lists.

## What worked

- Urgent play bugs were mostly fixed and live on the same day.
- On the last day of the week, new feature requests got tickets within minutes, and corrections by the creator were
  written into them at once.
- Requests that became a parent ticket with ordered child tickets kept all their parts.

## Suggestions for aiur v1

In this order, because the first three would have prevented most of the losses found here.

1. **Request ledger.** A request is its own record: original words, who asked, when, message link, state, and the tickets
   that serve it. Many requests to one ticket and many tickets to one request are both normal.
2. **Holds with a testable end,** and automatic return to the queue. Refuse a hold without one.
3. **Close on proof.** States for merged, released, switched on and confirmed, filled from the release record and not by
   the agent's own claim.
4. **Message splitting at intake.** The reply lists the requests it found, each with its ticket. The creator corrects the
   list in one line.
5. **Tickets by default.** Every bug or feature gets a ticket before work starts, also a small one that goes straight to a
   pull request. The agent never has to be asked.
6. **One order, generated,** with an alarm for a request that is outside it or untouched for 48 hours.
7. **One waiting list per person,** with default, date and working channel.
8. **Promises survive workers.** A stopped or failed worker puts the request back and reports the broken promise.
9. **Repeat detection.** A likely repeat is attached to its first request and raises it.
10. **Handoffs generated from the ledger,** so that a new session or login starts with every open request.
11. **A daily self-audit** that runs outside the agent and shows only what changed: new losses, expired holds, waits past
    their date, closed tickets without proof.

### Acceptance examples

| Given | Then |
|---|---|
| A ticket is held "until release 5", and release 5 goes live | It is back in the queue within minutes, with its old priority |
| A message holds four requests | Four records exist before the reply is sent, and the reply names them |
| A pull request merges and its feature is switched off | The request reads "merged, not switched on" and stays open |
| A worker is stopped halfway | The request reads "not started", and the person who was promised a result is told |
| The creator says "stop asking me for confirmations" | Everything waiting for a confirmation is listed and released, or the reason to keep it is shown |
| The same fault is reported a second time | The first request reopens, with both reports and the test that had passed |
| The daily check does not run | That itself is reported |

## What happened with the findings here

The lost requests now have tickets, the expired holds are lifted, and the questions that only the creator can answer are
on their to-do list.
