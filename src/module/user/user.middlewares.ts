import { Request, Response, NextFunction } from "express";
import z from "zod";
import { ListUsersQuerySchema } from "./user.schemas";

export const validateCreateUser = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    CreateUserSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: error.issues || "Validation failed" });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};

export const validateUpdateUser = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    UpdateUserSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: error.issues || "Validation failed" });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};

export const validateListUsersQuery = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    ListUsersQuerySchema.parse(req.query);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ message: error.issues || "Validation failed" });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};
