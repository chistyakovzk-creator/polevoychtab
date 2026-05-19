import { randomUUID } from "node:crypto";
import type {
  GeoPing,
  Shift,
  ShiftClaim,
  ShiftPoint,
  ShiftSession,
  SupportChatMessage,
  User,
  WorkerProfileStats,
  WorkReport
} from "./types.js";

interface CreateShiftInput {
  title: string;
  taskType: Shift["taskType"];
  payModel: Shift["payModel"];
  payValue: number;
  maxWorkers: number;
  plannedUnits: number;
  zoneLabel: string;
  dateISO: string;
  settings?: Record<string, string | number | boolean>;
  areaPolygon?: Array<{
    lat: number;
    lng: number;
  }>;
  areaPolygons?: Array<Array<{ lat: number; lng: number }>>;
  points: Array<{
    address: string;
    lat: number;
    lng: number;
    plannedUnits: number;
  }>;
}

export class InMemoryStore {
  users: User[] = [
    {
      id: "u-admin-1",
      fullName: "Администратор",
      role: "admin",
      rating: 5,
      blocked: false,
      avatarUrl: "https://i.pravatar.cc/200?img=12",
      passportPhotoUrl: "https://images.unsplash.com/photo-1586281380117-5a60ae2050cc?auto=format&fit=crop&w=600&q=80",
      city: "Вологда",
      address: "ул. Ленина, 10",
      phone: "+7 (921) 000-00-00",
      vkUrl: "https://vk.com/id1",
      telegram: "@admin_vologda"
    },
    {
      id: "u-worker-1",
      fullName: "Алексей Сидоров",
      role: "worker",
      rating: 4.5,
      blocked: false,
      avatarUrl: "https://i.pravatar.cc/200?img=33",
      passportPhotoUrl: "https://images.unsplash.com/photo-1618077360395-f3068be8e001?auto=format&fit=crop&w=600&q=80",
      city: "Череповец",
      address: "пр. Победы, 54, кв. 18",
      phone: "+7 (911) 345-67-89",
      vkUrl: "https://vk.com/alex_sidorov",
      telegram: "@alex_sidorov35"
    },
    {
      id: "u-operator-1",
      fullName: "Надежда Кириллова",
      role: "operator",
      rating: 5,
      blocked: false,
      avatarUrl: "https://i.pravatar.cc/200?img=52",
      passportPhotoUrl: "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=600&q=80",
      city: "Вологда",
      address: "ул. Герцена, 4",
      phone: "+7 (902) 555-12-12",
      vkUrl: "https://vk.com/nadezhda_ops",
      telegram: "@nadezhda_ops"
    },
    {
      id: "u-moderator-1",
      fullName: "Ольга Смирнова",
      role: "moderator",
      rating: 5,
      blocked: false,
      avatarUrl: "https://i.pravatar.cc/200?img=47",
      passportPhotoUrl: "https://images.unsplash.com/photo-1556157382-97eda2d62296?auto=format&fit=crop&w=600&q=80",
      city: "Вологда",
      address: "Окружное шоссе, 6",
      phone: "+7 (900) 222-33-44",
      vkUrl: "https://vk.com/olga_moderator",
      telegram: "@olga_moderator"
    }
  ];

  shifts: Shift[] = [];
  reports: WorkReport[] = [];
  supportMessages: SupportChatMessage[] = [];
  shiftClaims: ShiftClaim[] = [];
  shiftSessions: ShiftSession[] = [];
  geoPings: GeoPing[] = [];
  photoHashRegistry = new Set<string>();
  pointLastPhotoAt = new Map<string, number>();

  constructor() {
    const shift = this.createShift({
      title: "Раздача АПМ: Вологда и Череповец",
      taskType: "apm_distribution",
      payModel: "per_unit",
      payValue: 3,
      maxWorkers: 10,
      plannedUnits: 1200,
      zoneLabel: "Вологодская область",
      dateISO: new Date().toISOString(),
      areaPolygon: [
        { lat: 59.36, lng: 39.55 },
        { lat: 59.35, lng: 40.12 },
        { lat: 58.96, lng: 40.2 },
        { lat: 58.92, lng: 39.6 }
      ],
      points: [
        { address: "Вологда, ул. Мира 12, подъезд 1", lat: 59.2205, lng: 39.8916, plannedUnits: 120 },
        { address: "Череповец, Советский пр. 34, подъезд 2", lat: 59.1265, lng: 37.9091, plannedUnits: 110 },
        { address: "Великий Устюг, ул. Красная 7, подъезд 1", lat: 60.7604, lng: 46.3058, plannedUnits: 100 }
      ]
    });

    const now = Date.now();
    this.reports.push(
      {
        id: randomUUID(),
        shiftId: shift.id,
        workerId: "u-worker-1",
        pointId: shift.points[0].id,
        claimedUnits: 70,
        approvedUnits: 64,
        lat: shift.points[0].lat,
        lng: shift.points[0].lng,
        status: "approved",
        moderatorComment: "Подтверждено после проверки.",
        suspicious: false,
        createdAtISO: new Date(now - 1000 * 60 * 60).toISOString(),
        photos: []
      },
      {
        id: randomUUID(),
        shiftId: shift.id,
        workerId: "u-worker-1",
        pointId: shift.points[1].id,
        claimedUnits: 62,
        approvedUnits: 0,
        lat: shift.points[1].lat,
        lng: shift.points[1].lng,
        status: "pending",
        suspicious: false,
        createdAtISO: new Date(now - 1000 * 60 * 25).toISOString(),
        photos: []
      },
      {
        id: randomUUID(),
        shiftId: shift.id,
        workerId: "u-worker-1",
        pointId: shift.points[2].id,
        claimedUnits: 55,
        approvedUnits: 0,
        lat: shift.points[2].lat,
        lng: shift.points[2].lng,
        status: "rejected",
        moderatorComment: "Дублирующий ракурс, нужна пересъемка.",
        suspicious: true,
        createdAtISO: new Date(now - 1000 * 60 * 10).toISOString(),
        photos: []
      }
    );

    const demoChatAt = Date.now();
    this.supportMessages.push(
      {
        id: randomUUID(),
        threadOwnerId: "u-worker-1",
        authorId: "u-worker-1",
        body: "Здравствуйте! На точке не принимают отчёт — просят другую геометку. Что делать?",
        createdAtISO: new Date(demoChatAt - 1000 * 60 * 55).toISOString()
      },
      {
        id: randomUUID(),
        threadOwnerId: "u-worker-1",
        authorId: "u-admin-1",
        body: "Добрый день. Сделайте второе фото с табличкой адреса во весь кадр и пришлите снова — передам модератору.",
        createdAtISO: new Date(demoChatAt - 1000 * 60 * 40).toISOString()
      }
    );
  }

  addSupportMessage(input: { threadOwnerId: string; authorId: string; body: string }): SupportChatMessage {
    const msg: SupportChatMessage = {
      id: randomUUID(),
      threadOwnerId: input.threadOwnerId,
      authorId: input.authorId,
      body: input.body.trim(),
      createdAtISO: new Date().toISOString()
    };
    this.supportMessages.push(msg);
    return msg;
  }

  createShift(input: CreateShiftInput): Shift {
    const shiftId = randomUUID();
    const points: ShiftPoint[] = input.points.map((point) => ({
      id: randomUUID(),
      shiftId,
      address: point.address,
      lat: point.lat,
      lng: point.lng,
      plannedUnits: point.plannedUnits
    }));

    const areaPolygons =
      input.areaPolygons && input.areaPolygons.length > 0 ? input.areaPolygons : undefined;
    const areaPolygonFallback =
      input.areaPolygon && input.areaPolygon.length > 0
        ? input.areaPolygon
        : areaPolygons?.[0] ?? [];

    const shift: Shift = {
      id: shiftId,
      title: input.title,
      taskType: input.taskType,
      payModel: input.payModel,
      payValue: input.payValue,
      maxWorkers: input.maxWorkers,
      plannedUnits: input.plannedUnits,
      zoneLabel: input.zoneLabel,
      dateISO: input.dateISO,
      status: "published",
      settings: input.settings ?? {},
      areaPolygon: areaPolygonFallback,
      ...(areaPolygons ? { areaPolygons } : {}),
      points
    };

    this.shifts.push(shift);
    return shift;
  }

  createReport(input: {
    shiftId: string;
    workerId: string;
    pointId: string;
    claimedUnits: number;
    lat: number;
    lng: number;
    photoHashes: [string, string];
    photoUrls: [string, string];
  }): WorkReport {
    const now = Date.now();
    const lastPhotoAt = this.pointLastPhotoAt.get(input.pointId);
    if (lastPhotoAt && now - lastPhotoAt < 30_000) {
      throw new Error("Слишком быстро: между фото для одной точки должно пройти минимум 30 секунд.");
    }

    const duplicated = input.photoHashes.some((hash) => this.photoHashRegistry.has(hash));
    if (duplicated) {
      throw new Error("Обнаружен дублирующийся хеш фото. Отправка отчета заблокирована.");
    }

    input.photoHashes.forEach((hash) => this.photoHashRegistry.add(hash));
    this.pointLastPhotoAt.set(input.pointId, now);

    const reportId = randomUUID();
    const report: WorkReport = {
      id: reportId,
      shiftId: input.shiftId,
      workerId: input.workerId,
      pointId: input.pointId,
      claimedUnits: input.claimedUnits,
      approvedUnits: 0,
      lat: input.lat,
      lng: input.lng,
      status: "pending",
      suspicious: duplicated,
      createdAtISO: new Date(now).toISOString(),
      photos: [
        {
          id: randomUUID(),
          reportId,
          hash: input.photoHashes[0],
          url: input.photoUrls[0],
          createdAtISO: new Date(now).toISOString()
        },
        {
          id: randomUUID(),
          reportId,
          hash: input.photoHashes[1],
          url: input.photoUrls[1],
          createdAtISO: new Date(now).toISOString()
        }
      ]
    };

    this.reports.push(report);
    return report;
  }

  claimShift(shiftId: string, workerId: string): ShiftClaim {
    const shift = this.shifts.find((item) => item.id === shiftId);
    if (!shift) throw new Error("Задание не найдено.");
    if (shift.status !== "published" && shift.status !== "in_progress") {
      throw new Error("Задание недоступно для взятия.");
    }
    const worker = this.users.find((user) => user.id === workerId && user.role === "worker");
    if (!worker) throw new Error("Исполнитель не найден.");
    if (worker.blocked) throw new Error("Аккаунт заблокирован.");

    const activeClaims = this.shiftClaims.filter(
      (claim) => claim.workerId === workerId && claim.status === "active"
    );
    if (activeClaims.some((claim) => claim.shiftId === shiftId)) {
      return activeClaims.find((claim) => claim.shiftId === shiftId)!;
    }

    const workersOnShift = new Set(
      this.shiftClaims.filter((claim) => claim.shiftId === shiftId && claim.status === "active").map((c) => c.workerId)
    );
    if (workersOnShift.size >= shift.maxWorkers && !workersOnShift.has(workerId)) {
      throw new Error("Достигнут лимит исполнителей на это задание.");
    }

    const claim: ShiftClaim = {
      id: randomUUID(),
      shiftId,
      workerId,
      status: "active",
      claimedAtISO: new Date().toISOString()
    };
    this.shiftClaims.push(claim);
    if (shift.status === "published") {
      shift.status = "in_progress";
    }
    return claim;
  }

  startShiftSession(shiftId: string, workerId: string): ShiftSession {
    const claim = this.shiftClaims.find(
      (item) => item.shiftId === shiftId && item.workerId === workerId && item.status === "active"
    );
    if (!claim) {
      throw new Error("Сначала возьмите задание на главном экране.");
    }
    const existing = this.shiftSessions.find(
      (session) => session.workerId === workerId && session.status === "active"
    );
    if (existing) {
      if (existing.shiftId === shiftId) return existing;
      throw new Error("У вас уже идёт другая смена. Завершите её перед началом новой.");
    }

    const session: ShiftSession = {
      id: randomUUID(),
      shiftId,
      workerId,
      claimId: claim.id,
      status: "active",
      startedAtISO: new Date().toISOString()
    };
    this.shiftSessions.push(session);
    return session;
  }

  endShiftSession(sessionId: string, workerId: string): ShiftSession {
    const session = this.shiftSessions.find((item) => item.id === sessionId && item.workerId === workerId);
    if (!session) throw new Error("Смена не найдена.");
    if (session.status === "ended") return session;
    session.status = "ended";
    session.endedAtISO = new Date().toISOString();
    const claim = this.shiftClaims.find((item) => item.id === session.claimId);
    if (claim) claim.status = "completed";
    return session;
  }

  recordGeoPing(sessionId: string, workerId: string, lat: number, lng: number): GeoPing {
    const session = this.shiftSessions.find(
      (item) => item.id === sessionId && item.workerId === workerId && item.status === "active"
    );
    if (!session) throw new Error("Активная смена не найдена.");

    const ping: GeoPing = {
      id: randomUUID(),
      sessionId,
      workerId,
      lat,
      lng,
      recordedAtISO: new Date().toISOString()
    };
    this.geoPings.push(ping);
    return ping;
  }

  getWorkerProfile(workerId: string): WorkerProfileStats | null {
    const user = this.users.find((item) => item.id === workerId);
    if (!user) return null;

    const reports = this.reports.filter((report) => report.workerId === workerId);
    const approvedReports = reports.filter((report) => report.status === "approved");
    const rejectedReports = reports.filter((report) => report.status === "rejected");
    const pendingReports = reports.filter((report) => report.status === "pending");
    const totalApprovedUnits = approvedReports.reduce((acc, report) => acc + report.approvedUnits, 0);

    const earnings = approvedReports.reduce((acc, report) => {
      const shift = this.shifts.find((item) => item.id === report.shiftId);
      if (!shift) return acc;
      return shift.payModel === "fixed" ? acc + shift.payValue : acc + shift.payValue * report.approvedUnits;
    }, 0);

    const approvalRate = reports.length === 0 ? 0 : Math.round((approvedReports.length / reports.length) * 100);

    return {
      user,
      completedTasks: approvedReports.length,
      pendingReports: pendingReports.length,
      approvedReports: approvedReports.length,
      rejectedReports: rejectedReports.length,
      totalApprovedUnits,
      earnings,
      approvalRate,
      activeClaim: this.shiftClaims.find((claim) => claim.workerId === workerId && claim.status === "active"),
      activeSession: this.shiftSessions.find((session) => session.workerId === workerId && session.status === "active")
    };
  }

  createMobileReport(input: {
    shiftId: string;
    workerId: string;
    pointId: string;
    claimedUnits: number;
    lat: number;
    lng: number;
    photoHashes: [string, string];
    photoDataUrls: [string, string];
    capturedAtISO: string;
    cameraOnly: boolean;
  }): WorkReport {
    if (!input.cameraOnly) {
      throw new Error("Разрешены только снимки с камеры приложения.");
    }
    const urls = input.photoDataUrls.map((dataUrl, index) => {
      if (!dataUrl.startsWith("data:image/")) {
        throw new Error(`Фото ${index + 1}: неверный формат.`);
      }
      return dataUrl;
    }) as [string, string];
    return this.createReport({
      shiftId: input.shiftId,
      workerId: input.workerId,
      pointId: input.pointId,
      claimedUnits: input.claimedUnits,
      lat: input.lat,
      lng: input.lng,
      photoHashes: input.photoHashes,
      photoUrls: urls
    });
  }
}

export const store = new InMemoryStore();
