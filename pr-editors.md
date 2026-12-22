Closes #3791

Everybody who may edit a game can write to its agent, each in a chat of their own. Until now only the game's owner could. Kevin on #3791: "if a player has edit access to a game, they can message agents. otherwise they cant even see the editor screen".

## Who may do what

| | Owner | Admin | Another editor | Somebody who may only play |
|---|---|---|---|---|
| Write in the editor's chat and in the chat beside the game | yes | yes | yes | no |
| Read somebody else's chat | no | no | no | no |
| Get answers in a running task's chat, which all editors share | yes | yes | yes | no |
| Start a task by asking for a change | yes | yes | yes, on their own allowance | no |
| Stop a task by asking | yes | yes | no | no |
| Chat about a finished task | yes | no | no | no |
| Dictate and call live | yes | yes | yes | no |

The server checks all of it. The page only decides what it shows.

- **Message limits** go by the person, not by the game, as in the first part: the studio's owner and admins have none, also in somebody else's game. Every other maker has 60 messages and 20 pictures an hour and 200 answers a day, in all games together.
- **When access ends during a conversation:** the answer on its way is thrown away. The person can neither read nor write there any more.
- **Pictures:** only the person who sent a picture can open it, for as long as they may edit the game.

## What people see

- Somebody who may only play reads "Only people who can edit this game can chat with its agent."
- In a finished task's chat an editor reads "Only the game's owner can chat about a finished task."
- The game's menu has "Ask for a change" for everybody who may edit it. Assets can be attached from the catalogue by all of them.

Nothing moves on the screen.

No database change: the chats already have one thread for each person, game and version. No new setting.

## Local tests

Policy: partial
Tested head: @@HEAD@@
Base: origin/main @ @@BASE@@
Selection: the API's chats, voice and pictures, and the app's chats, game page, catalogue and allowlist.

@@TESTS@@

What they check: the owner, an invited editor, an admin, somebody who may only play and somebody signed out, in the editor's chat and beside the game. An editor's task starts in their own name, and none stops for them. Access that ends while the agent answers. The studio's owner and an admin write 61 messages within an hour in somebody else's game, and a maker's messages in two games add up to 60.

Not tested: a real microphone, and the agent's real answers.

## Related work

- Reused: the chats' threads for each person, `isCurrentGameEditor`, and the limits of the first part (#@@BOX@@).
- Overlap: @@OVERLAP@@
- Verdict: build

## Review

@@REVIEW@@

## NUC checks needed

With the account of an invited editor, at 390x844 and 1440x900:

- Open the game's editor and write to the agent. An answer comes. The owner's messages are not there.
- Ask for a small change. A task starts under the editor's name.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_019kxXwK2y4hdC8NFqWSkgty
