import { Controller, Get, Logger } from "@nestjs/common";
import { ApiExcludeController, ApiResponse } from "@nestjs/swagger";
import { oneLine } from "common-tags";
import { AuthRequired } from "../../utils/decorators";
import { SchedulerService } from "./scheduler.service";

// Triggering a run is an admin action: require a Bearer JWT even though this
// is a GET (the global AuthGuard lets unauthenticated GETs through otherwise).
@AuthRequired()
@ApiExcludeController()
@Controller("scheduler")
export class SchedulerController {
  private readonly logger = new Logger(SchedulerController.name);

  constructor(private scheduler: SchedulerService) {}

  @Get("run")
  @ApiResponse({
    status: 200,
    description: oneLine`
      Run the scheduler manually. If the scheduler is already running,
      this does nothing.
    `,
  })
  async run(): Promise<""> {
    // We run the scheduler as a separate job, but ignore the results.
    // Do not wait on the scheduler. Scheduler runs can take minutes...
    this.scheduler.run().then(null, (err) => this.logger.error(err));
    return "";
  }
}
