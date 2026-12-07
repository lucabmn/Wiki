import type { SeedUser } from "./spaces.ts";

export type SeedPage = {
  key: string;
  space: string;
  parent?: string;
  title: string;
  author: SeedUser["key"];
  daysAgo: number;
  status?: "draft" | "published";
  /** Markdown. Links to other seed pages use `](page:<key>)`. */
  body: string;
};

const fence = "```";

export const PAGES: SeedPage[] = [
  // Engineering ---------------------------------------------------------------
  {
    key: "eng-handbook",
    space: "engineering",
    title: "Engineering handbook",
    author: "jonas",
    daysAgo: 21,
    body: `Fernhill builds Fern, a picking robot that works the rows of commercial greenhouses. This handbook is where the
engineering team writes down how we work, so nobody has to learn it by accident.

## What lives here

- [How we work](page:eng-how-we-work): planning, reviews and on-call.
- [Development setup](page:eng-setup): getting a laptop from zero to a running simulator.
- [Fern-3 platform overview](page:eng-platform): the robot, its software and how they fit together.
- [Release process](page:eng-release): how a change reaches the fleet.

## Principles

1. **The grower's harvest comes first.** A robot that stops picking costs a customer money within the hour.
2. **Small changes, shipped often.** A change you can explain in one sentence is a change you can roll back.
3. **Write it down.** If you answered the same question twice, it belongs on a page.

> [!TIP]
> Not sure where something goes? Put it on the closest page and add a line to the outline. Someone will tidy it up.`,
  },
  {
    key: "eng-how-we-work",
    space: "engineering",
    parent: "eng-handbook",
    title: "How we work",
    author: "jonas",
    daysAgo: 14,
    body: `We plan in two-week cycles. Each cycle has one **focus** per squad and a short list of fixes that come from the
support queue.

## The cycle

| Day | What happens |
| --- | --- |
| Monday, week 1 | Planning: each squad picks its focus and writes a one-paragraph goal |
| Daily | Fifteen-minute standup, in the squad's channel if half the team is remote |
| Thursday, week 2 | Demo: show what works on a real robot or in the simulator |
| Friday, week 2 | Retro and a quiet afternoon for cleanup |

## Squads

- **Perception** owns cameras, ripeness detection and the [perception stack](page:eng-perception).
- **Motion** owns the arm, the base and [motion planning](page:eng-motion).
- **Fleet** owns everything between the robot and the cloud: telemetry, updates and the grower dashboard.

## Reviews and on-call

Every change gets a review; see the [code review guidelines](page:eng-code-review). One engineer per squad is on call each
week; the [on-call rotation](page:eng-oncall) explains the handover.`,
  },
  {
    key: "eng-code-review",
    space: "engineering",
    parent: "eng-how-we-work",
    title: "Code review guidelines",
    author: "ines",
    daysAgo: 9,
    body: `A review is a conversation about the change, not a gate. Aim to respond within one working day.

## For the author

- Keep the pull request small. Under 400 changed lines is a good target; split larger work behind a flag.
- Write the description for someone who was on holiday: **why** the change exists, what you tested and what could break.
- Anything that touches motion control needs a simulator run attached. Link the recording.

## For the reviewer

- Start with the description, then the tests, then the code.
- Separate blocking comments from suggestions. Prefix suggestions with ==nit:== so the author can skip them.
- Approve when the change is safe and better than what we had. It does not need to be perfect.

> [!WARNING]
> Changes to the safety controller (\`fern-safety\`) need two approvals, one of them from the Motion squad lead.

## Checklist

- [x] Tests cover the new behaviour
- [x] The change is behind a flag if it alters robot behaviour
- [ ] The changelog entry is written for growers, not for us`,
  },
  {
    key: "eng-oncall",
    space: "engineering",
    parent: "eng-how-we-work",
    title: "On-call rotation",
    author: "jonas",
    daysAgo: 30,
    body: `On-call runs Monday 10:00 to Monday 10:00, one engineer per squad. The Fleet squad's on-call engineer is the first
responder for anything a grower reports through Support.

## Handover

On Monday morning, the outgoing engineer posts a short handover in the on-call channel:

1. Open incidents and what is being watched.
2. Robots that are behaving oddly but have not caused an incident yet.
3. Anything that changed in the alerting rules.

## When you are paged

- Acknowledge within 15 minutes, even if you only say that you are looking.
- If a robot is stopped in a greenhouse, call the grower's site contact. They often know more than the telemetry.
- Escalate to the squad lead after 45 minutes without a clear cause.

> [!NOTE]
> On-call weeks are paid at the rate in the [benefits overview](page:people-benefits). Swap weeks freely; just update the
> calendar.`,
  },
  {
    key: "eng-setup",
    space: "engineering",
    parent: "eng-handbook",
    title: "Development setup",
    author: "ines",
    daysAgo: 5,
    body: `This gets a new laptop to a running Fern simulator in about an hour. Ask in the engineering channel if a step
fails; then fix this page.

## Prerequisites

- A Fernhill laptop with full-disk encryption (IT sets this up; see [access and accounts](page:it-access)).
- Docker Desktop and at least 16 GB of free memory for the simulator.

## Steps

${fence}bash
git clone git@git.fernhill.example:fern/fern.git
cd fern
make bootstrap      # installs toolchains and pre-commit hooks
make sim            # starts the greenhouse simulator on http://localhost:8080
${fence}

The simulator starts with the *Tomato hall, row 4* scenario. Press **P** to start a picking run.

## Common problems

- **The simulator window stays black.** Your GPU drivers are out of date; run \`make doctor\` for the exact version.
- **\`make bootstrap\` asks for a token.** You are not in the \`fern-dev\` group yet. Ask IT.`,
  },
  {
    key: "eng-platform",
    space: "engineering",
    title: "Fern-3 platform overview",
    author: "jonas",
    daysAgo: 40,
    body: `Fern-3 is the third generation of our picking robot, in the field since spring. A robot is a wheeled base that rides on
the greenhouse heating rails, a six-axis arm and a camera head.

## Hardware at a glance

| Part | Detail |
| --- | --- |
| Base | Rail-riding, 0.6 m/s, docks for charging at the end of each row |
| Arm | Six axes, soft gripper with a cutting blade |
| Cameras | Two stereo pairs plus one hyperspectral camera for ripeness |
| Compute | One edge GPU module, one safety microcontroller |
| Battery | 8 hours of picking, 90 minutes to recharge |

## Software

The robot runs three groups of services:

1. The [perception stack](page:eng-perception) finds fruit and judges ripeness.
2. [Motion planning](page:eng-motion) plans the arm path and the cut.
3. The fleet agent reports telemetry and receives updates; see [ADR 012](page:eng-adr-012).

The safety microcontroller sits outside all of this. It can stop the arm on its own, and nothing in software can
override it.`,
  },
  {
    key: "eng-perception",
    space: "engineering",
    parent: "eng-platform",
    title: "Perception stack",
    author: "ines",
    daysAgo: 12,
    body: `Perception turns camera frames into a list of fruit the arm can pick, each with a position, a ripeness score and a
confidence.

## Pipeline

1. **Capture.** Both stereo pairs fire together at 15 Hz; the hyperspectral camera fires once per plant.
2. **Detect.** A detection model finds fruit and stems in the left image of each pair.
3. **Locate.** Stereo matching gives each fruit a 3D position, accurate to about 4 mm at arm's length.
4. **Judge.** The ripeness model combines colour and hyperspectral data into a score from 0 to 1.

Fruit with a ripeness above the grower's threshold and a confidence above 0.8 are passed to
[motion planning](page:eng-motion).

## Models

We retrain the detection model every cycle with new frames from the fleet. Frames are only collected from growers who
opted in, and they never leave our EU storage.

> [!IMPORTANT]
> Never ship a model that was evaluated only on the validation set. Run it on the **held-out greenhouse** first.`,
  },
  {
    key: "eng-motion",
    space: "engineering",
    parent: "eng-platform",
    title: "Motion planning",
    author: "jonas",
    daysAgo: 18,
    body: `Motion planning takes the list of pickable fruit and turns it into arm movements that are fast, gentle and never
touch the plant's main stem.

## How a pick works

- Order the fruit so the arm moves from top to bottom and never crosses its own path.
- Plan an approach that comes from below the fruit, so leaves are pushed away rather than torn.
- Close the gripper, cut the stem 1 cm above the calyx and place the fruit in the crate.

A full pick takes 6 to 9 seconds. Most of that time is the approach; the cut itself takes 0.3 seconds.

## Limits we do not cross

- The arm never moves faster than 1 m/s within 30 cm of a detected person.
- If the planner cannot find a path within 200 ms, it skips the fruit and moves on.`,
  },
  {
    key: "eng-adrs",
    space: "engineering",
    title: "Architecture decisions",
    author: "jonas",
    daysAgo: 60,
    body: `We record significant technical decisions as short architecture decision records (ADRs). An ADR explains the
context, the decision and its consequences, so that a future reader understands **why** we chose what we chose.

## Writing an ADR

- Create a page under this one, titled \`ADR NNN: decision in a few words\`.
- Keep it to one screen. Link to longer analysis instead of pasting it.
- Once accepted, an ADR is not edited. A later ADR can supersede it.

## Index

- [ADR 012: Move robot telemetry to MQTT](page:eng-adr-012)`,
  },
  {
    key: "eng-adr-012",
    space: "engineering",
    parent: "eng-adrs",
    title: "ADR 012: Move robot telemetry to MQTT",
    author: "jonas",
    daysAgo: 3,
    status: "draft",
    body: `**Status:** proposed

## Context

Robots send telemetry over HTTPS every ten seconds. On greenhouse Wi-Fi this fails often, and a robot that cannot reach
us buffers up to an hour of data, then drops it. Growers with poor coverage lose exactly the data we need to help them.

## Decision

Move telemetry to MQTT over TLS with persistent sessions. The fleet agent publishes to a broker we run in the EU region.
Commands to robots stay on the existing HTTPS channel for now.

## Consequences

- Robots keep a smaller buffer because the broker acknowledges messages as they arrive.
- We run one more piece of infrastructure. The Fleet squad owns it and adds it to the [on-call rotation](page:eng-oncall).
- The grower dashboard needs a new ingest path; estimated at one cycle.`,
  },
  {
    key: "eng-release",
    space: "engineering",
    title: "Release process",
    author: "ines",
    daysAgo: 7,
    body: `Robot software ships every two weeks, at the end of each cycle. Hotfixes can ship at any time.

## Rings

| Ring | Robots | Wait before the next ring |
| --- | --- | --- |
| Lab | The four robots in our test greenhouse | 2 days |
| Friends | Growers who opted into early updates, about 10% of the fleet | 3 days |
| Everyone | The rest of the fleet, in batches of 50 | — |

Updates only install while a robot is docked and charging, never during a picking run.

## Stopping a release

Anyone can stop a release. Post in the release channel with the robot id and what you saw; the release manager pauses the
rollout and replies within the hour.

> [!CAUTION]
> Never roll back a robot by hand in the field. Use the fleet dashboard, which also restores the matching safety
> firmware.`,
  },

  // People --------------------------------------------------------------------
  {
    key: "people-welcome",
    space: "people",
    title: "Welcome to Fernhill",
    author: "ines",
    daysAgo: 25,
    body: `We are glad you are here. Fernhill Robotics has 46 people in Utrecht and Lund, and a robot fleet working in
greenhouses across six countries.

## Start here

- [Your first week](page:people-first-week) walks you through day one to day five.
- [Who's who](page:people-whos-who) tells you who to ask about what.
- [Time off and holidays](page:people-time-off) and the [benefits overview](page:people-benefits) cover the practical side.

## How we treat each other

We disagree openly and decide quickly. We assume good intent, and we say so when something lands badly. Nobody at
Fernhill is too senior to answer a question or too junior to ask one.`,
  },
  {
    key: "people-first-week",
    space: "people",
    parent: "people-welcome",
    title: "Your first week",
    author: "ines",
    daysAgo: 11,
    body: `Your manager and an onboarding buddy will guide you through the week. This page is the checklist they use.

## Day one

- [x] Collect your laptop and badge from the front desk
- [ ] Sign in to your accounts; see [access and accounts](page:it-access)
- [ ] Lunch with your buddy
- [ ] Read the [Engineering handbook](page:eng-handbook) or the [Support playbook](page:support-playbook), depending on your team

## Days two to four

- Shadow a colleague in your team for at least half a day.
- Spend one morning in the test greenhouse. Wear closed shoes; the floors are wet.
- Pick a small first task with your manager. It should be done by Friday.

## Day five

Join the Friday demo and introduce yourself in two sentences: what you did before, and one thing you hope to learn here.`,
  },
  {
    key: "people-whos-who",
    space: "people",
    parent: "people-welcome",
    title: "Who's who",
    author: "mara",
    daysAgo: 35,
    body: `| Person | Role | Ask them about |
| --- | --- | --- |
| Mara Lindqvist | CEO and co-founder | Strategy, customers, anything that feels stuck |
| Jonas Becker | Head of engineering | Architecture, hiring engineers, the robot fleet |
| Ines Duarte | Head of people and support | Onboarding, time off, the support queue |
| Theo Okafor | Account executive | Pricing questions and grower relationships |

Everyone else is in the company directory with a photo and a short note on what they work on.`,
  },
  {
    key: "people-time-off",
    space: "people",
    title: "Time off and holidays",
    author: "ines",
    daysAgo: 50,
    body: `Everyone gets **28 days** of paid holiday a year, plus public holidays in the country where your contract is based.

## Booking time off

1. Agree the dates with your manager, ideally four weeks ahead for anything longer than a week.
2. Enter them in the HR system so payroll and the team calendar update.
3. If you are on the [on-call rotation](page:eng-oncall), arrange a swap first.

## Sick leave

Tell your manager as early as you can on the first day. You do not need a doctor's note for the first five days.

> [!NOTE]
> Unused holiday carries over until the end of March. After that it lapses, so please take your time off.`,
  },
  {
    key: "people-benefits",
    space: "people",
    title: "Benefits overview",
    author: "ines",
    daysAgo: 45,
    body: `## What everyone gets

- Pension contribution of 6% of salary, matched up to a further 2%.
- A public transport pass or a bike lease, your choice.
- A yearly [learning budget](page:people-learning) of 1,500 euros.
- Lunch on office days.

## On-call allowance

Engineers on call receive a fixed allowance of 350 euros per week, plus time off in lieu for every night they are paged
after 22:00.

## Parental leave

Fernhill tops up statutory parental leave to full salary for the first 16 weeks, for every parent.`,
  },
  {
    key: "people-salary-bands",
    space: "people",
    parent: "people-benefits",
    title: "Salary bands 2027",
    author: "ines",
    daysAgo: 12,
    body: `Only the people team can see this page. Bands are reviewed every January; offers stay inside the band for the role.

| Band | Roles | Range (EUR, yearly) |
| --- | --- | --- |
| B1 | Support specialist, junior engineer | 42,000 – 52,000 |
| B2 | Field technician, engineer | 52,000 – 66,000 |
| B3 | Senior engineer, team lead support | 66,000 – 82,000 |
| B4 | Staff engineer, head of department | 82,000 – 98,000 |

## How we use the bands

- New offers start in the lower half unless the person brings rare experience; note the reason in the offer file.
- A promotion moves you into the next band at no less than 6% more.
- The yearly review compares everyone against the band midpoint; Ines prepares it, Mara signs it off.`,
  },
  {
    key: "people-learning",
    space: "people",
    parent: "people-benefits",
    title: "Learning budget",
    author: "ines",
    daysAgo: 8,
    body: `The learning budget is 1,500 euros per person per calendar year. Use it for courses, conferences, books or
certifications that help you in your work.

## How to use it

- Small purchases under 100 euros: buy them and claim the expense.
- Anything larger: send a one-line note to your manager first. Approval is the norm, not the exception.
- Conference trips also get up to three working days that do not count as holiday.

Share what you learned. A short write-up on a wiki page or a ten-minute slot at the Friday demo is enough.`,
  },
  {
    key: "people-remote",
    space: "people",
    title: "Remote and hybrid work",
    author: "mara",
    daysAgo: 2,
    body: `Most of us work hybrid. We ask everyone to be in their office on **Tuesday and Thursday**, when teams plan and
demo. The other days are yours to arrange.

## Working from abroad

You can work from another EU country for up to four weeks a year. Outside the EU, ask the People team first; there are
tax and data rules we have to check.

## Equipment

We pay for a desk chair and a monitor for your home office, up to 600 euros. Order through the People team so the
equipment is insured.`,
  },

  // Support -------------------------------------------------------------------
  {
    key: "support-playbook",
    space: "support",
    title: "Support playbook",
    author: "ines",
    daysAgo: 16,
    body: `Support keeps growers picking. When a robot stops, the grower is losing fruit and labour time, so we answer fast
and say plainly what we know and what we do not.

## Our promises

- Every ticket gets a human reply within the time in [ticket priorities and SLAs](page:support-priorities).
- We never close a ticket without the grower confirming the problem is solved.
- If we need engineering, we follow [escalation to engineering](page:support-escalation) and tell the grower we did.

## Tone

Write like a helpful colleague on the phone. Short sentences, no blame, and a clear next step at the end of every reply.`,
  },
  {
    key: "support-priorities",
    space: "support",
    parent: "support-playbook",
    title: "Ticket priorities and SLAs",
    author: "ines",
    daysAgo: 4,
    body: `| Priority | Meaning | First reply | Update every |
| --- | --- | --- | --- |
| P1 | Robots stopped and fruit is at risk today | 15 minutes, day or night | 1 hour |
| P2 | Robots picking slowly or skipping rows | 2 working hours | 1 working day |
| P3 | Questions, dashboard issues, feature requests | 1 working day | 3 working days |

## Setting the priority

Ask the grower one question: *Will you lose fruit today if this is not fixed?* If yes, it is P1, whatever the ticket
says.

> [!TIP]
> When unsure between two priorities, pick the higher one. Lowering a priority later costs nothing.`,
  },
  {
    key: "support-escalation",
    space: "support",
    parent: "support-playbook",
    title: "Escalation to engineering",
    author: "jonas",
    daysAgo: 6,
    body: `Escalate when you have worked through [troubleshooting a stalled robot](page:support-stalled) and the robot still
does not pick, or straight away for anything involving safety.

## What to include

- The robot id and the greenhouse name.
- What the grower saw, in their words, and when it started.
- What you already tried and what happened.
- A link to the robot's telemetry view for the last two hours.

Page the Fleet on-call engineer for P1 tickets. For P2 and P3, post in the support-escalations channel; the squad that
owns the area picks it up within a working day.`,
  },
  {
    key: "support-stalled",
    space: "support",
    title: "Troubleshooting a stalled robot",
    author: "ines",
    daysAgo: 1,
    body: `Work through these steps with the grower on the phone. Most stalls are solved by step three.

1. **Check the status light.** Green and blinking means it is picking. Amber means it is waiting for something. Red means
   the safety controller stopped it.
2. **Amber: look at the rail.** Leaves or a crate on the heating rail are the most common cause. Ask the grower to clear
   it; the robot resumes by itself.
3. **Amber after clearing: restart the run.** In the grower dashboard, choose the robot and press *Resume row*.
4. **Red: do not restart remotely.** Ask the grower to check that nobody is near the arm, then press the reset button on
   the base. If it turns red again, escalate as P1.

> [!WARNING]
> Never ask a grower to open the arm housing. Only trained technicians may do that.`,
  },
  {
    key: "support-onboarding",
    space: "support",
    title: "Customer onboarding checklist",
    author: "ines",
    daysAgo: 20,
    body: `A new grower goes live in four weeks. Support owns the checklist; Sales hands over once the contract is signed.

## Before installation

- [x] Site survey done: rail type, Wi-Fi coverage, charging spots
- [x] Ripeness thresholds agreed with the head grower
- [ ] Site contacts and on-call numbers entered in the CRM

## Installation week

- [ ] Robots installed and mapped, one row at a time
- [ ] Two greenhouse staff trained on the dashboard and the reset button
- [ ] First full picking night supervised by our technician

## After go-live

Call the head grower after one week and again after one month. Note what they liked and what they would change.`,
  },

  // Sales ---------------------------------------------------------------------
  {
    key: "sales-pitch",
    space: "sales",
    title: "Our pitch in one page",
    author: "mara",
    daysAgo: 10,
    body: `## The problem

Greenhouse growers cannot find enough pickers. Harvests are lost not because the fruit is bad, but because nobody picks
it in time.

## What we offer

Fern robots pick tomatoes and cucumbers through the night, judge ripeness better than the human eye and hand the morning
crew full crates. Growers rent robots per season, so there is no large upfront investment.

## Why us

- **Proven in the field.** Over 400 robots picking in six countries.
- **Gentle.** Under 1% of picked fruit is damaged, about the same as an experienced picker.
- **Simple to run.** Two greenhouse staff learn the dashboard in a day.

See [pricing and packaging](page:sales-pricing) for numbers and [handling common objections](page:sales-objections) before
your first call.`,
  },
  {
    key: "sales-pricing",
    space: "sales",
    title: "Pricing and packaging",
    author: "mara",
    daysAgo: 15,
    body: `We rent robots per picking season. All prices exclude VAT.

| Package | Robots | Price per robot per month | Includes |
| --- | --- | --- | --- |
| Pilot | 2–4 | 2,400 euros | Installation, training, P1 support at night |
| Season | 5–30 | 1,950 euros | Pilot, plus a dedicated support contact |
| Estate | 30+ | On request | Season, plus on-site technician days |

## Discounts

Sales may give up to 10% for a two-season commitment. Anything beyond that needs Mara's approval.

> [!IMPORTANT]
> Never promise a picking rate in a contract. Quote the range from the grower's own pilot instead.`,
  },
  {
    key: "sales-objections",
    space: "sales",
    title: "Handling common objections",
    author: "mara",
    daysAgo: 13,
    body: `## "Robots will damage the plants."

Show the damage numbers from the grower's own pilot. Offer a visit to a reference greenhouse at night, when the robots
are working.

## "Our Wi-Fi is not good enough."

Robots keep picking without a connection and upload their data later. We check coverage during the site survey and add
access points if needed, at cost.

## "It is too expensive."

Compare one robot with the picking hours it replaces over a season, using the grower's own wage costs. Most growers break
even within the first season. If the numbers do not work, say so. A grower who feels oversold will not renew.`,
  },

  // IT & Security (private) ---------------------------------------------------
  {
    key: "it-access",
    space: "it",
    title: "Access and accounts",
    author: "jonas",
    daysAgo: 19,
    body: `Every Fernhill account is tied to your Microsoft work account, with multi-factor sign-in required.

## What you get on day one

- Email, calendar and chat.
- The wiki, the HR system and the expense tool.
- Engineering only: the code host and the simulator cluster, after your manager adds you to \`fern-dev\`.

## Fleet access

Access to the fleet dashboard is granted per role and reviewed every quarter. Production robot access requires a
hardware security key.

## Leaving Fernhill

Accounts are disabled at 17:00 on your last day. Return your laptop and security key to IT before you go.`,
  },
  {
    key: "it-incident",
    space: "it",
    title: "Security incident response plan",
    author: "jonas",
    daysAgo: 28,
    body: `A security incident is anything that may have exposed company or customer data, or given someone unauthorised
control over a robot.

## First hour

1. Report it in the security channel or call the security lead. Do not investigate alone.
2. The security lead decides the severity and opens an incident document.
3. Contain first: disable accounts, revoke keys or isolate robots before looking for the cause.

## Within 72 hours

If personal data may be affected, the security lead and Mara decide whether to notify the data protection authority.
Customers with affected robots are told within 24 hours, by phone.

See also: [laptop lost or stolen](page:it-laptop).`,
  },
  {
    key: "it-laptop",
    space: "it",
    parent: "it-incident",
    title: "Laptop lost or stolen",
    author: "jonas",
    daysAgo: 22,
    body: `> [!CAUTION]
> Report a lost laptop **immediately**, even outside working hours. Call the IT emergency number on the back of your badge.

IT will lock and wipe the laptop remotely and revoke its certificates. Your data is safe because every Fernhill laptop
is encrypted.

## What you do

- Report the loss to IT and, for theft, to the police. Ask for the report number.
- Change your password from another device once IT confirms the lock.
- Pick up a replacement laptop from IT; restoring your setup takes about two hours.`,
  },
];
