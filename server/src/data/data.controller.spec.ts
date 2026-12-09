import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { TransactionDetails } from "../database/entities/transaction-details.entity";
import { DataController } from "./data.controller";

describe("DataController", () => {
  let controller: DataController;
  const repository = { delete: jest.fn().mockResolvedValue(undefined) };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DataController],
      providers: [
        {
          provide: getRepositoryToken(TransactionDetails),
          useValue: repository,
        },
      ],
    }).compile();

    controller = module.get<DataController>(DataController);
  });

  it("should be defined", () => {
    expect(controller).toBeDefined();
  });

  it("clears every transaction detail", async () => {
    await expect(controller.clearDetails()).resolves.toBe("");
    expect(repository.delete).toHaveBeenCalledWith({});
  });
});
