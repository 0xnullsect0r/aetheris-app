// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
import { ActionBox, ButtonLink, FactsLine, NumberedRows, Section, SpecTable } from "@/vendor/brand/components/parts";
import { APK_URL, APP_REPO_URL, REPO_URL } from "@/components/site/Frame";

/** aetheris.aricummings.com: the project page (MASTER.md "Page pattern"), then the owner's sign-in. */
export function Landing() {
  return (
    <>
      <section className="hero">
        <div className="wrap hero__inner hero__inner--aside">
          <div>
            <p className="eyebrow">Aetheris Orchestrator · in daily use · Android in closed test</p>
            <h1 className="h1 hero__title">A personal orchestrator that hands real work to coding agents.</h1>
            <p className="hero__line">
              Aetheris talks with you, remembers what matters, works out when it may reach you, and gives real building work to Claude Code workers on your
              own machines. The app puts all of it in your pocket: chat with Aetheris, open any agent&apos;s thread, and watch every step as it happens.
            </p>
            <div className="hero__facts">
              <FactsLine facts={["Open source", "AGPL-3.0", "Android and web", "Self-hosted", "Claude Code"]} />
            </div>
            <div className="hero__actions actions">
              <ButtonLink href="/test">Join the Android test</ButtonLink>
              <ButtonLink href={REPO_URL} kind="secondary" external>
                Source code
              </ButtonLink>
            </div>
          </div>
          <div className="hidden lg:block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/screens/phone-thread.png" alt="The Aetheris app on a phone: a reply with its turn folded into one line" width={390} height={844} className="ml-auto max-h-[34rem] w-auto border border-line-strong" />
          </div>
        </div>
      </section>

      <Section label="What it is" id="what">
        <div className="reading rich">
          <p>
            Most assistants answer and forget. Aetheris is built the other way round: a thin, capped brain that talks with you and keeps track of things, and
            workers that do the actual work, each one a long-running Claude Code session with its own task, its own thread and a way to ask you when it is stuck.
          </p>
          <p>
            It is made for one person and the machines they own, and published as free software so anyone can run their own. There is no hosted service: every
            instance belongs to whoever runs it.
          </p>
        </div>
      </Section>

      <Section label="What it does" id="features">
        <NumberedRows
          items={[
            { name: "Watch it work", text: "A running turn shows a spinner and its thinking as it streams. When it ends it folds into one line — thought for 12 s, ran 3 tool calls and 1 bash script — and a tap shows every call, command and output." },
            { name: "One thread per project", text: "Talk straight to a project's worker, or ask Aetheris about it. Workers' Claude Code sessions come through call by call, sub-agents included." },
            { name: "Answer with a tap", text: "Workers ask only what they must; their questions arrive as buttons and as a notification. Interrupt a turn, pause, resume or stop a worker from the thread." },
            { name: "Remembers, with lifetimes", text: "Memories last a conversation, a while, or for good, and are searched when they matter instead of stuffed into every prompt." },
            { name: "Knows when to reach you", text: "\"Quiet till I say so\", school hours, \"only if it's urgent\": standing rules decide whether a message waits, goes quietly, or comes through." },
            { name: "Yours, on your hardware", text: "One docker compose runs the orchestrator and the app. One owner per instance, passkeys to sign in, phones paired with a code. Voice is there, off until you turn it on." },
          ]}
        />
      </Section>

      <Section label="Screens" id="screens">
        <figure>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/screens/web-chat.png" alt="The web app: the thread list, a reply with its folded activity line, and a worker's question with answer buttons" width={1440} height={900} loading="lazy" className="w-full h-auto border border-line-strong" />
          <figcaption className="label mt-2">The web app on a laptop. The phone app shows the same conversation.</figcaption>
        </figure>
      </Section>

      <Section label="Run your own" id="self-host">
        <ActionBox
          title="One compose file"
          text={
            <>
              Download the compose file and <code>.env.example</code> from the latest release, fill in your keys, <code>docker compose up -d</code>, then make
              yourself the owner on <code>/setup</code> and pair your phone. The README has every setting.
            </>
          }
        >
          <ButtonLink href={`${APP_REPO_URL}#run-your-own`} external>Read the guide</ButtonLink>
          <ButtonLink href={APK_URL} kind="secondary" external>Android APK</ButtonLink>
        </ActionBox>
      </Section>

      <Section label="Platforms" id="platforms">
        <SpecTable
          caption="Where Aetheris runs"
          head={["Part", "State", "Notes"]}
          rows={[
            ["Android app", "Closed test on Google Play", "Android 10 or newer; also as an APK"],
            ["Web app", "With every instance", "Any current browser; passkeys to sign in"],
            ["Orchestrator", "Docker or a user service", "Linux; Python 3.13"],
            ["Workers", "Claude Code CLI", "On the same machine or a workstation it can reach"],
          ]}
        />
      </Section>

      <Section label="Questions" id="faq">
        <dl className="reading grid gap-6">
          {[
            ["Can I run it myself?", "Yes. You need a machine with Docker, an Anthropic API key for the orchestrator (it has hard daily and monthly spend caps), and a Claude subscription for the workers."],
            ["Can I sign in here?", "Only its owner can: this site runs its author's own instance. Run yours and you are the owner of that one."],
            ["Does it need Discord?", "No. The app is the way to talk to it. Discord still works as an optional second surface."],
            ["Does it talk?", "If you want: replies read aloud (ElevenLabs or a local voice) and dictation are settings, both off by default."],
            ["What is the licence?", "The GNU Affero General Public License v3 (AGPL-3.0-or-later): use it, change it, share it; if you run a changed version for others, offer them its source."],
          ].map(([q, a]) => (
            <div key={q}>
              <dt className="h3">{q}</dt>
              <dd className="mt-2 text-paper">{a}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}
