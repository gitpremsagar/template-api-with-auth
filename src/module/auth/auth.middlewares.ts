import { Request, Response, NextFunction } from "express";
import { SignupFormSchema } from "./auth.schemas";
import { SigninFormSchema } from "./auth.schemas";
import { UpdateProfileFormSchema } from "./auth.schemas";
import { ChangePasswordFormSchema } from "./auth.schemas";
import z from "zod";
import jwt from "jsonwebtoken";
import { AuthUserPayload } from "../../lib/user";

export interface AuthenticatedRequest extends Request {
  user?: AuthUserPayload;
}

const getAccessToken = (req: Request): string | undefined => {
  const bearer = req.headers["authorization"]?.split(" ")[1];
  if (bearer) return bearer;
  return req.cookies?.accessToken;
};

export const validateSignupForm = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    SignupFormSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Signup Form Validation error:\n", error);
      res.status(400).json({ message: error });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};

export const validateSigninForm = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    SigninFormSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Signin Form Validation error:\n", error);
      res.status(400).json({ message: error });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};

export const validateUpdateProfileForm = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    UpdateProfileFormSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Update profile validation error:\n", error);
      res.status(400).json({ message: error.issues || "Validation failed" });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};

export const validateChangePasswordForm = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    ChangePasswordFormSchema.parse(req.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Change password validation error:\n", error);
      res.status(400).json({ message: error.issues || "Validation failed" });
      return;
    }
    res.status(500).json({ message: "Internal server error" });
    return;
  }
  next();
};

export const validateAccessToken = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const token = getAccessToken(req);
  if (!token) {
    res.status(401).json({ message: "Access token is missing" });
    return;
  }

  try {
    const decoded = jwt.verify(
      token,
      process.env.ACCESS_TOKEN_JWT_SECRET!
    ) as AuthUserPayload;
    req.user = decoded;
  } catch {
    res.status(401).json({ message: "Invalid token" });
    return;
  }
  next();
};

export const requireAdmin = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const user = req.user;

  if (!user) {
    res.status(401).json({ message: "Authentication required" });
    return;
  }

  const allowedTypes = ["ADMIN", "SUPER_ADMIN"];
  if (!allowedTypes.includes(user.userType)) {
    res.status(403).json({ message: "Admin access required" });
    return;
  }

  next();
};

export const requireSuperAdmin = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const user = req.user;

  if (!user) {
    res.status(401).json({ message: "Authentication required" });
    return;
  }

  if (user.userType !== "SUPER_ADMIN") {
    res.status(403).json({ message: "Super Admin access required" });
    return;
  }

  next();
};
