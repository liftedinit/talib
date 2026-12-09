import { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AuthGuard } from "../auth/auth.guard";
import { JwtConfigService } from "../config/jwt/configuration.service";
import { GeoSchedulerController } from "./geo-scheduler/geo-scheduler.controller";
import { GeoSchedulerService } from "./geo-scheduler/geo-scheduler.service";
import { MetricsSchedulerController } from "./metrics-scheduler/metrics-scheduler.controller";
import { MetricsSchedulerService } from "./metrics-scheduler/metrics-scheduler.service";
import { SchedulerController } from "./scheduler/scheduler.controller";
import { SchedulerService } from "./scheduler/scheduler.service";

// Only the routing and guard are under test. Stub the service modules so the
// spec does not load their database and network import chains.
jest.mock("./scheduler/scheduler.service", () => ({
  SchedulerService: class SchedulerService {},
}));
jest.mock("./metrics-scheduler/metrics-scheduler.service", () => ({
  MetricsSchedulerService: class MetricsSchedulerService {},
}));
jest.mock("./geo-scheduler/geo-scheduler.service", () => ({
  GeoSchedulerService: class GeoSchedulerService {},
}));

const SECRET = "test-secret";

// The manual "run" endpoints are GETs, which the global AuthGuard treats as
// public unless marked @AuthRequired(). They must never be reachable without
// a valid token.
describe("scheduler run endpoints require authentication", () => {
  let app: INestApplication;
  let token: string;
  const services = {
    scheduler: { run: jest.fn().mockResolvedValue(undefined) },
    metricsScheduler: { run: jest.fn().mockResolvedValue(undefined) },
    geoScheduler: { run: jest.fn().mockResolvedValue(undefined) },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: SECRET })],
      controllers: [
        SchedulerController,
        MetricsSchedulerController,
        GeoSchedulerController,
      ],
      providers: [
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: JwtConfigService, useValue: { secret: SECRET } },
        { provide: SchedulerService, useValue: services.scheduler },
        {
          provide: MetricsSchedulerService,
          useValue: services.metricsScheduler,
        },
        { provide: GeoSchedulerService, useValue: services.geoScheduler },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    token = await moduleRef.get(JwtService).signAsync({ sub: 0 });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => jest.clearAllMocks());

  describe.each(Object.keys(services))("GET /%s/run", (name) => {
    const path = `/${name}/run`;
    const run = services[name].run;

    it("rejects a request without a token", async () => {
      await request(app.getHttpServer()).get(path).expect(401);
      expect(run).not.toHaveBeenCalled();
    });

    it("rejects a request with an invalid token", async () => {
      await request(app.getHttpServer())
        .get(path)
        .set("Authorization", "Bearer not-a-real-token")
        .expect(401);
      expect(run).not.toHaveBeenCalled();
    });

    it("runs the scheduler for an authenticated request", async () => {
      await request(app.getHttpServer())
        .get(path)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(run).toHaveBeenCalledTimes(1);
    });
  });
});
