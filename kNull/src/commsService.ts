import type { CalendarEvent, WorkspaceEmail } from './types';

export interface DraftedEmailReply {
  emailId: string;
  toName: string;
  toEmail: string;
  subject: string;
  body: string;
}

export interface DraftedCalendarInvite {
  title: string;
  timeLabel: string;
  durationMin: number;
  location: string;
  attendees: string[];
  notes: string;
}

export class CommsService {
  private emails: WorkspaceEmail[] = [];
  private events: CalendarEvent[] = [];
  private seq = 10;

  constructor() {
    this.seedWorkspaceData();
  }

  private seedWorkspaceData(): void {
    this.emails = [
      {
        id: 'mail-1',
        fromName: 'Dr. Elena Vance',
        fromEmail: 'elena.vance@orbital-ops.io',
        subject: 'Edge Cluster v4.3 Rollout Window',
        preview: 'Can you confirm the 16:00 UTC canary window and our 18ms latency budget?',
        body:
          'Hi Commander,\n\nWe finished pre-flight telemetry on eu-west-2. Please confirm if we are green for the 16:00 UTC canary rollout and whether the 18ms p99 latency threshold still holds.\n\nBest,\nElena',
        timestamp: '09:42',
        unread: true,
        priority: 'high',
        tag: 'OPS',
      },
      {
        id: 'mail-2',
        fromName: 'Marcus Chen',
        fromEmail: 'm.chen@helix-core.dev',
        subject: 'PR #418: Spatial Shader Half-Res Bloom',
        preview: 'GPU frame time dropped from 11.4ms to 6.8ms on mobile WebGL2.',
        body:
          'Hey Commander,\n\nThe half-resolution bloom pass cut GPU frame time from 11.4ms to 6.8ms on mobile viewports. Ready for your final architecture sign-off before merge.\n\n— Marcus',
        timestamp: '09:15',
        unread: true,
        priority: 'normal',
        tag: 'CODE',
      },
      {
        id: 'mail-3',
        fromName: 'Sora Takahashi',
        fromEmail: 'sora@aether-labs.io',
        subject: 'Design Review Deck: Quantum HUD',
        preview: 'Uploaded revised Bento glass contrast tokens and hand-tracking PIP specs.',
        body:
          'Hi Commander,\n\nI updated the Quantum HUD spec with higher-contrast cyan/violet glass tokens and the auto-start webcam hand-tracking PIP layout. Let us review during our 13:00 check-in.\n\n— Sora',
        timestamp: '08:28',
        unread: true,
        priority: 'normal',
        tag: 'DESIGN',
      },
      {
        id: 'mail-4',
        fromName: 'MCP Telemetry Bot',
        fromEmail: 'alerts@orbital-ops.io',
        subject: 'Weekly MCP Bridge Health Digest',
        preview: '99.98% uptime across File System, Terminal, Browser, and Comms bridges.',
        body:
          'Automated Digest:\n- File System Bridge: 99.99% OK\n- Terminal Sandbox: 99.98% OK\n- Browser Mesh: 99.97% OK\n- Gmail & Calendar Bridge: 100.00% OK\nNo anomalies detected.',
        timestamp: 'Yesterday',
        unread: false,
        priority: 'normal',
        tag: 'SYSTEM',
      },
    ];

    this.events = [
      {
        id: 'cal-1',
        title: 'Spatial Core Architecture Sync',
        timeLabel: '10:30 – 11:15',
        durationMin: 45,
        location: 'Holo-Room B',
        attendees: ['Dr. Elena Vance', 'Marcus Chen'],
        notes: 'Finalize Node Graph DAG telemetry & Event Mesh partition strategy.',
        status: 'confirmed',
      },
      {
        id: 'cal-2',
        title: '1:1 Lead Dev & HUD Design Check-in',
        timeLabel: '13:00 – 13:30',
        durationMin: 30,
        location: 'Comms Bridge #2',
        attendees: ['Sora Takahashi'],
        notes: 'Walk through Quantum HUD deck and shortcut ergonomics.',
        status: 'confirmed',
      },
      {
        id: 'cal-3',
        title: 'Edge Cluster v4.3 Canary Review',
        timeLabel: '15:30 – 16:15',
        durationMin: 45,
        location: 'Mission Ops Channel',
        attendees: ['Dr. Elena Vance', 'DevOps Mesh'],
        notes: 'Go/no-go check before eu-west-2 production canary.',
        status: 'upcoming',
      },
    ];
  }

  public getEmails(): WorkspaceEmail[] {
    return this.emails;
  }

  public getUnreadEmails(): WorkspaceEmail[] {
    return this.emails.filter((e) => e.unread);
  }

  public getUnreadCount(): number {
    return this.emails.filter((e) => e.unread).length;
  }

  public getEvents(): CalendarEvent[] {
    return this.events;
  }

  public markEmailRead(id: string): boolean {
    const target = this.emails.find((e) => e.id === id);
    if (!target) return false;
    target.unread = false;
    return true;
  }

  public findEmailByQuery(query: string): WorkspaceEmail | undefined {
    const lower = query.toLowerCase();
    return (
      this.emails.find(
        (e) =>
          lower.includes(e.fromName.toLowerCase().split(' ').pop() ?? '') ||
          lower.includes(e.fromName.toLowerCase()) ||
          lower.includes(e.subject.toLowerCase()) ||
          lower.includes(e.tag.toLowerCase())
      ) ??
      this.emails.find((e) => e.unread) ??
      this.emails[0]
    );
  }

  public createReplyDraft(emailId: string, ownerName: string, customNote?: string): DraftedEmailReply | null {
    const target = this.emails.find((e) => e.id === emailId);
    if (!target) return null;

    let body: string;
    if (customNote && customNote.trim().length > 2) {
      body = `Hi ${target.fromName.split(' ')[0]},\n\n${customNote.trim()}\n\nBest,\n${ownerName}`;
    } else if (target.id === 'mail-1') {
      body = `Hi Elena,\n\nConfirmed — we are green for the 16:00 UTC canary window on eu-west-2. The 18ms p99 latency budget holds.\n\nBest,\n${ownerName}`;
    } else if (target.id === 'mail-2') {
      body = `Hi Marcus,\n\nGreat speedup on the half-res bloom pass. Architecture sign-off granted — clear to merge PR #418.\n\nBest,\n${ownerName}`;
    } else {
      body = `Hi ${target.fromName.split(' ')[0]},\n\nThanks for the update on "${target.subject}". Reviewed and aligned on next steps.\n\nBest,\n${ownerName}`;
    }

    return {
      emailId: target.id,
      toName: target.fromName,
      toEmail: target.fromEmail,
      subject: target.subject.startsWith('Re:') ? target.subject : `Re: ${target.subject}`,
      body,
    };
  }

  public commitSentReply(draft: DraftedEmailReply): WorkspaceEmail | null {
    const target = this.emails.find((e) => e.id === draft.emailId);
    if (target) {
      target.unread = false;
      target.replied = true;
    }
    return target ?? null;
  }

  public parseMeetingRequest(rawCommand: string): DraftedCalendarInvite {
    const timeMatch = rawCommand.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{2}:\d{2})\b/i);
    const timeLabel = timeMatch ? `${timeMatch[1].toUpperCase()} (30m)` : '17:00 – 17:30';

    const withMatch = rawCommand.match(/\bwith\s+([a-zA-Z]+(?:\s+[a-zA-Z]+)?)/i);
    const attendee = withMatch ? withMatch[1].trim() : 'Dr. Elena Vance';

    const aboutMatch = rawCommand.match(/\b(?:about|for|on|regarding)\s+(.+?)(?:\s+at\s+\d|\s+with\s+|$)/i);
    const title = aboutMatch
      ? aboutMatch[1].replace(/[.?!]+$/, '').trim()
      : `Sync with ${attendee}`;

    return {
      title: title.charAt(0).toUpperCase() + title.slice(1),
      timeLabel,
      durationMin: 30,
      location: 'Holo-Bridge #1',
      attendees: [attendee],
      notes: `Scheduled via Knull Spatial Core from command: "${rawCommand}"`,
    };
  }

  public addCalendarEvent(invite: DraftedCalendarInvite): CalendarEvent {
    this.seq += 1;
    const ev: CalendarEvent = {
      id: `cal-${this.seq}`,
      title: invite.title,
      timeLabel: invite.timeLabel,
      durationMin: invite.durationMin,
      location: invite.location,
      attendees: invite.attendees,
      notes: invite.notes,
      status: 'confirmed',
    };
    this.events.push(ev);
    return ev;
  }

  public buildUnreadSummary(): { headline: string; detail: string; spoken: string } {
    const unread = this.getUnreadEmails();
    if (unread.length === 0) {
      return {
        headline: 'Inbox Zero',
        detail: 'All workspace messages have been read and triaged.',
        spoken: 'Your Gmail inbox is completely clear with zero unread messages.',
      };
    }
    const lines = unread.map(
      (e, i) => `${i + 1}. [${e.tag}] ${e.fromName} — "${e.subject}" (${e.timestamp}): ${e.preview}`
    );
    const top = unread[0];
    return {
      headline: `${unread.length} Unread Workspace Email${unread.length > 1 ? 's' : ''}`,
      detail: lines.join('\n'),
      spoken: `You have ${unread.length} unread emails. Top priority is from ${top.fromName} regarding ${top.subject}.`,
    };
  }

  public buildScheduleSummary(): { headline: string; detail: string; spoken: string } {
    if (this.events.length === 0) {
      return {
        headline: 'Open Calendar',
        detail: 'No meetings are scheduled for today.',
        spoken: 'Your calendar is completely open today.',
      };
    }
    const lines = this.events.map(
      (ev, i) => `${i + 1}. ${ev.timeLabel} — ${ev.title} (${ev.location} • ${ev.attendees.join(', ')})`
    );
    const next = this.events[0];
    return {
      headline: `${this.events.length} Events on Today's Calendar`,
      detail: lines.join('\n'),
      spoken: `You have ${this.events.length} events today. Next up is ${next.title} at ${next.timeLabel} with ${next.attendees.join(' and ')}.`,
    };
  }
}
