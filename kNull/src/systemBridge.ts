import type {
  DeviceAppItem,
  LaptopFileItem,
  LaptopState,
  OrderPlatform,
  PhoneNotificationItem,
  PhoneState,
} from './types';

export interface OrderMenuOption {
  name: string;
  priceInr: number;
  etaMin: number;
}

export const ORDER_CATALOG: Record<OrderPlatform, OrderMenuOption[]> = {
  Zomato: [
    { name: 'Paneer Tikka Bowl', priceInr: 349, etaMin: 28 },
    { name: 'Margherita Pizza', priceInr: 429, etaMin: 32 },
    { name: 'Veg Biryani Combo', priceInr: 319, etaMin: 25 },
    { name: 'Cold Coffee & Club Sandwich', priceInr: 259, etaMin: 22 },
  ],
  Blinkit: [
    { name: 'Milk, Bread & Eggs Pack', priceInr: 215, etaMin: 11 },
    { name: 'Fresh Fruits & Veggies', priceInr: 320, etaMin: 12 },
    { name: 'Snacks & Cold Drinks', priceInr: 285, etaMin: 10 },
    { name: 'Coffee & Oats Essentials', priceInr: 399, etaMin: 14 },
  ],
};

export interface PlacedOrderRecord {
  id: string;
  platform: OrderPlatform;
  item: string;
  priceInr: number;
  etaMin: number;
  timestamp: string;
}

export class SystemBridgeService {
  public laptop: LaptopState;
  public phone: PhoneState;
  public recentOrders: PlacedOrderRecord[] = [];
  private seq = 1;

  constructor() {
    this.laptop = {
      wifi: true,
      bluetooth: true,
      dnd: false,
      volume: 65,
      brightness: 80,
      apps: [
        { id: 'terminal', name: 'Terminal', running: true, statusText: 'zsh • ~/workspace' },
        { id: 'browser', name: 'Browser', running: true, statusText: 'MakeMyTrip / YouTube' },
        { id: 'spotify', name: 'Spotify', running: false, statusText: 'Background Audio' },
        { id: 'editor', name: 'Code Editor', running: true, statusText: 'KnullCore.ts' },
        { id: 'files', name: 'File Manager', running: false, statusText: 'Standby' },
      ],
      files: [
        {
          id: 'file-1',
          name: 'project_build_cache.tmp',
          path: '~/Workspace/tmp/project_build_cache.tmp',
          size: '142 MB',
        },
        {
          id: 'file-2',
          name: 'client_proposal_v3.pdf',
          path: '~/Documents/client_proposal_v3.pdf',
          size: '4.8 MB',
        },
        {
          id: 'file-3',
          name: 'local_env_backup.zip',
          path: '~/Projects/KnullCore/local_env_backup.zip',
          size: '28.4 MB',
        },
        {
          id: 'file-4',
          name: 'old_screenshots.tar',
          path: '~/Downloads/old_screenshots.tar',
          size: '86.2 MB',
        },
      ],
    };

    this.phone = {
      hotspot: false,
      silent: false,
      battery: 84,
      signal: '5G • 4/4',
      apps: [
        { id: 'zomato', name: 'Zomato', running: false, statusText: 'Food Delivery' },
        { id: 'blinkit', name: 'Blinkit', running: false, statusText: '10-Min Groceries' },
        { id: 'makemytrip', name: 'MakeMyTrip', running: false, statusText: 'Bus / Flights' },
        { id: 'whatsapp', name: 'WhatsApp', running: true, statusText: 'ADB Synced' },
        { id: 'instagram', name: 'Instagram', running: false, statusText: 'Feed & DMs' },
        { id: 'spotify', name: 'Spotify', running: false, statusText: 'Music Stream' },
      ],
      notifications: [
        {
          id: 'notif-1',
          app: 'Messages',
          sender: 'Alex',
          text: 'Hey! Are we still on for dinner at 8 PM tonight?',
          time: '2m ago',
          replied: false,
        },
        {
          id: 'notif-2',
          app: 'Home Fiber',
          sender: 'Billing Alert',
          text: 'Monthly broadband bill due today: ₹799 (Simulated).',
          time: '14m ago',
          replied: false,
          paymentAmountInr: 799,
        },
        {
          id: 'notif-3',
          app: 'Courier',
          sender: 'Express Delivery',
          text: 'Your hardware sensor kit is out for delivery (ETA 4:30 PM).',
          time: '38m ago',
          replied: false,
        },
      ],
    };
  }

  public toggleLaptopSetting(key: 'wifi' | 'bluetooth' | 'dnd', force?: boolean): boolean {
    const next = force !== undefined ? force : !this.laptop[key];
    this.laptop[key] = next;
    return next;
  }

  public setLaptopVolume(value: number): number {
    this.laptop.volume = Math.max(0, Math.min(100, Math.round(value)));
    return this.laptop.volume;
  }

  public setLaptopBrightness(value: number): number {
    this.laptop.brightness = Math.max(10, Math.min(100, Math.round(value)));
    return this.laptop.brightness;
  }

  public setLaptopAppRunning(appId: string, force?: boolean): DeviceAppItem | null {
    const app = this.laptop.apps.find((a) => a.id === appId);
    if (!app) return null;
    app.running = force !== undefined ? force : !app.running;
    if (app.id === 'terminal') app.statusText = app.running ? 'zsh • ~/workspace' : 'Closed';
    else if (app.id === 'browser') app.statusText = app.running ? 'Active session' : 'Closed';
    else if (app.id === 'editor') app.statusText = app.running ? 'KnullCore.ts' : 'Closed';
    else if (app.id === 'files') app.statusText = app.running ? `${this.laptop.files.length} items indexed` : 'Standby';
    return app;
  }

  public findLaptopFile(queryOrId?: string): LaptopFileItem | null {
    if (this.laptop.files.length === 0) return null;
    if (!queryOrId) return this.laptop.files[0];
    const lower = queryOrId.toLowerCase();
    return (
      this.laptop.files.find(
        (f) =>
          f.id === queryOrId ||
          f.name.toLowerCase() === lower ||
          f.name.toLowerCase().includes(lower) ||
          (lower.includes('temp') && f.name.endsWith('.tmp')) ||
          (lower.includes('cache') && f.name.includes('cache')) ||
          (lower.includes('backup') && f.name.includes('backup')) ||
          (lower.includes('proposal') && f.name.includes('proposal')) ||
          (lower.includes('screenshot') && f.name.includes('screenshot'))
      ) ?? this.laptop.files[0]
    );
  }

  public deleteLaptopFile(fileId: string): LaptopFileItem | null {
    const idx = this.laptop.files.findIndex((f) => f.id === fileId);
    if (idx === -1) return null;
    const [removed] = this.laptop.files.splice(idx, 1);
    const filesApp = this.laptop.apps.find((a) => a.id === 'files');
    if (filesApp && filesApp.running) {
      filesApp.statusText = `${this.laptop.files.length} items indexed`;
    }
    return removed;
  }

  public restoreSampleFileIfEmpty(): LaptopFileItem {
    if (this.laptop.files.length > 0) return this.laptop.files[0];
    this.seq += 1;
    const sample: LaptopFileItem = {
      id: `file-gen-${this.seq}`,
      name: `workspace_cache_${this.seq}.tmp`,
      path: `~/Workspace/tmp/workspace_cache_${this.seq}.tmp`,
      size: '96 MB',
    };
    this.laptop.files.push(sample);
    return sample;
  }

  public togglePhoneSetting(key: 'hotspot' | 'silent', force?: boolean): boolean {
    const next = force !== undefined ? force : !this.phone[key];
    this.phone[key] = next;
    return next;
  }

  public setPhoneAppRunning(appId: string, force?: boolean): DeviceAppItem | null {
    const app = this.phone.apps.find((a) => a.id === appId);
    if (!app) return null;
    app.running = force !== undefined ? force : !app.running;
    return app;
  }

  public replyToPhoneNotification(notifId: string, replyText: string): PhoneNotificationItem | null {
    const target = this.phone.notifications.find((n) => n.id === notifId);
    if (!target) return null;
    target.replied = true;
    target.replyText = replyText;
    return target;
  }

  public markNotificationPaid(notifId: string): PhoneNotificationItem | null {
    const target = this.phone.notifications.find((n) => n.id === notifId);
    if (!target) return null;
    target.replied = true;
    target.replyText = `Paid ₹${target.paymentAmountInr ?? 0} (Simulated)`;
    return target;
  }

  public estimateOrderOption(platform: OrderPlatform, rawItemText: string): OrderMenuOption {
    const clean = rawItemText.trim();
    const lower = clean.toLowerCase();
    const catalog = ORDER_CATALOG[platform];
    const matched = catalog.find(
      (opt) =>
        opt.name.toLowerCase() === lower ||
        lower.includes(opt.name.toLowerCase()) ||
        opt.name
          .toLowerCase()
          .split(/[\s,&]+/)
          .some((tok) => tok.length >= 4 && lower.includes(tok))
    );
    if (matched) return matched;

    // Deterministic simulated price for custom item text
    let hash = 0;
    for (let i = 0; i < clean.length; i++) {
      hash = (hash * 31 + clean.charCodeAt(i)) % 250;
    }
    const priceInr = platform === 'Zomato' ? 249 + hash : 169 + hash;
    const formattedName = clean.charAt(0).toUpperCase() + clean.slice(1);
    return {
      name: formattedName,
      priceInr,
      etaMin: platform === 'Blinkit' ? 12 : 28,
    };
  }

  public recordOrder(platform: OrderPlatform, item: string, priceInr: number, etaMin: number, timestamp: string): PlacedOrderRecord {
    this.seq += 1;
    const rec: PlacedOrderRecord = {
      id: `ord-${this.seq}`,
      platform,
      item,
      priceInr,
      etaMin,
      timestamp,
    };
    this.recentOrders.unshift(rec);
    if (this.recentOrders.length > 8) this.recentOrders.length = 8;

    // Add live delivery notification on Phone Bridge
    this.phone.notifications.unshift({
      id: `notif-ord-${this.seq}`,
      app: platform,
      sender: `${platform} Order Confirmed`,
      text: `${item} (₹${priceInr}) confirmed — arriving in ~${etaMin} mins.`,
      time: 'Just now',
      replied: false,
    });
    if (this.phone.notifications.length > 8) this.phone.notifications.length = 8;

    return rec;
  }
}
