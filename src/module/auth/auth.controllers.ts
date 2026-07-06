import dotenv from "dotenv";
dotenv.config();

import { Request, Response } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { AuthenticatedRequest } from "./auth.middlewares";
import { prisma } from "../../lib/prisma";
import { omitPassword, toAuthUserPayload } from "../../lib/user";

const cookieOptions = () => {
  const isProduction = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? ("none" as const) : ("lax" as const),
    path: "/",
  };
};

export const signup = async (req: Request, res: Response) => {
  const { email, password, name, phone } = req.body;

  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    return res.status(409).json({ message: "User already exists" });
  }

  const hashedPassword = await bcrypt.hash(
    password,
    +process.env.BCRYPT_SALT_ROUNDS!
  );

  try {
    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        name,
        phone,
        userType: "CUSTOMER",
      },
    });

    res.status(201).json({
      message: "User created successfully",
      user: omitPassword(user),
    });
    return;
  } catch (error) {
    console.error("Error creating user:\n", error);
    res.status(500).json({ message: "Internal server error" });
    return;
  }
};

export const signin = async (req: Request, res: Response) => {
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    return res.status(404).json({ message: "Invalid email or password" });
  }

  const isValidPassword = await bcrypt.compare(password, user.password);
  if (!isValidPassword) {
    return res.status(401).json({ message: "Invalid email or password" });
  }

  const userData = toAuthUserPayload(user);

  const accessToken = jwt.sign(
    { ...userData },
    process.env.ACCESS_TOKEN_JWT_SECRET!,
    { expiresIn: +process.env.ACCESS_TOKEN_JWT_EXPIRY! }
  );
  const refreshToken = jwt.sign(
    { userId: user.id },
    process.env.REFRESH_TOKEN_JWT_SECRET!,
    { expiresIn: +process.env.REFRESH_TOKEN_JWT_EXPIRY! }
  );

  const options = cookieOptions();

  res
    .cookie("refreshToken", refreshToken, options)
    .cookie("accessToken", accessToken, {
      ...options,
      httpOnly: false,
    })
    .json({ accessToken, user: userData });
  return;
};

export const signout = async (_req: Request, res: Response) => {
  const options = {
    ...cookieOptions(),
    maxAge: 0,
  };

  res
    .status(200)
    .cookie("refreshToken", "", options)
    .cookie("accessToken", "", {
      ...options,
      httpOnly: false,
    })
    .json({ success: true, message: "Logged out successfully" });
  return;
};

export const refreshAccessToken = async (req: Request, res: Response) => {
  const refreshToken = req.cookies.refreshToken;

  if (!refreshToken) {
    return res.status(401).json({ message: "Refresh token is missing" });
  }

  try {
    const decoded = jwt.verify(
      refreshToken,
      process.env.REFRESH_TOKEN_JWT_SECRET!
    ) as { userId: string };

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
    });
    if (!user) {
      return res.status(401).json({ message: "Invalid refresh token" });
    }

    const userData = toAuthUserPayload(user);

    const accessToken = jwt.sign(
      { ...userData },
      process.env.ACCESS_TOKEN_JWT_SECRET!,
      { expiresIn: +process.env.ACCESS_TOKEN_JWT_EXPIRY! }
    );

    const isProduction = process.env.NODE_ENV === "production";

    res
      .status(200)
      .cookie("accessToken", accessToken, {
        httpOnly: false,
        secure: isProduction,
        sameSite: isProduction ? ("none" as const) : ("lax" as const),
        path: "/",
      })
      .json({ accessToken, user: userData });
    return;
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      (error.name === "TokenExpiredError" || error.name === "JsonWebTokenError")
    ) {
      return res
        .status(401)
        .json({ message: "Invalid or expired refresh token" });
    }
    console.error("Error refreshing access token:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const decodeAccessToken = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({ user: omitPassword(user) });
  } catch (error) {
    console.error("Error decoding access token:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getUserProfile = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({ user: omitPassword(user) });
  } catch (error) {
    console.error("Error getting user profile:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const updateProfile = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  try {
    const userId = req.user!.id;
    const { name, phone, email } = req.body;

    const updateData: { name?: string; phone?: string | null; email?: string } = {};
    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone || null;
    if (email !== undefined) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing && existing.id !== userId) {
        return res.status(409).json({ message: "Email already in use" });
      }
      updateData.email = email;
    }

    const user = await prisma.user.update({
      where: { id: userId },
      data: updateData,
    });

    res.json({ user: omitPassword(user) });
  } catch (error) {
    console.error("Error updating profile:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const changePassword = async (
  req: AuthenticatedRequest,
  res: Response
) => {
  try {
    const userId = req.user!.id;
    const { oldPassword, newPassword } = req.body;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const isValid = await bcrypt.compare(oldPassword, user.password);
    if (!isValid) {
      return res.status(401).json({ message: "Current password is incorrect" });
    }

    const hashedPassword = await bcrypt.hash(
      newPassword,
      +process.env.BCRYPT_SALT_ROUNDS!
    );

    await prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    res.json({ message: "Password updated successfully" });
  } catch (error) {
    console.error("Error changing password:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};
