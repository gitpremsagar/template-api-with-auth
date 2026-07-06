import dotenv from "dotenv";
dotenv.config();

import { Response } from "express";
import bcrypt from "bcrypt";
import { UserType } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { omitPassword } from "../../lib/user";
import { AuthenticatedRequest } from "../auth/auth.middlewares";
import { ListUsersQuerySchema } from "./user.schemas";

const isAdminRole = (userType: UserType) =>
  userType === UserType.ADMIN || userType === UserType.SUPER_ADMIN;

export const listUsers = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { userType, search, page, limit } = ListUsersQuerySchema.parse(req.query);

    const where: {
      userType?: UserType;
      OR?: Array<{ name?: { contains: string }; email?: { contains: string } }>;
    } = {};

    if (userType) where.userType = userType;
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { email: { contains: search } },
      ];
    }

    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      users: users.map(omitPassword),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Error listing users:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getUserById = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({ user: omitPassword(user) });
  } catch (error) {
    console.error("Error getting user:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const createUser = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { name, email, password, phone, userType } = req.body;
    const currentUser = req.user!;

    if (userType === UserType.ADMIN && currentUser.userType !== UserType.SUPER_ADMIN) {
      return res.status(403).json({
        message: "Only Super Admin can create an Admin user.",
      });
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({ message: "User with this email already exists" });
    }

    const hashedPassword = await bcrypt.hash(
      password,
      +process.env.BCRYPT_SALT_ROUNDS!
    );

    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        phone,
        userType,
      },
    });

    res.status(201).json({ user: omitPassword(user) });
  } catch (error) {
    console.error("Error creating user:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const updateUser = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const currentUser = req.user!;
    const { name, email, phone, password, userType } = req.body;

    const targetUser = await prisma.user.findUnique({ where: { id } });
    if (!targetUser) {
      return res.status(404).json({ message: "User not found" });
    }

    if (
      isAdminRole(targetUser.userType) &&
      currentUser.userType !== UserType.SUPER_ADMIN
    ) {
      return res.status(403).json({
        message: "Only Super Admin can modify Admin users.",
      });
    }

    if (
      userType === UserType.ADMIN &&
      currentUser.userType !== UserType.SUPER_ADMIN
    ) {
      return res.status(403).json({
        message: "Only Super Admin can promote a user to Admin.",
      });
    }

    if (email) {
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing && existing.id !== id) {
        return res.status(409).json({ message: "Email already in use" });
      }
    }

    const updateData: {
      name?: string;
      email?: string;
      phone?: string | null;
      password?: string;
      userType?: UserType;
    } = {};

    if (name !== undefined) updateData.name = name;
    if (email !== undefined) updateData.email = email;
    if (phone !== undefined) updateData.phone = phone;
    if (userType !== undefined) updateData.userType = userType;
    if (password !== undefined) {
      updateData.password = await bcrypt.hash(
        password,
        +process.env.BCRYPT_SALT_ROUNDS!
      );
    }

    const user = await prisma.user.update({
      where: { id },
      data: updateData,
    });

    res.json({ user: omitPassword(user) });
  } catch (error) {
    console.error("Error updating user:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const deleteUser = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const currentUser = req.user!;

    if (id === currentUser.id) {
      return res.status(400).json({ message: "You cannot delete your own account" });
    }

    const targetUser = await prisma.user.findUnique({ where: { id } });
    if (!targetUser) {
      return res.status(404).json({ message: "User not found" });
    }

    if (
      isAdminRole(targetUser.userType) &&
      currentUser.userType !== UserType.SUPER_ADMIN
    ) {
      return res.status(403).json({
        message: "Only Super Admin can delete Admin users.",
      });
    }

    if (targetUser.userType === UserType.SUPER_ADMIN) {
      const superAdminCount = await prisma.user.count({
        where: { userType: UserType.SUPER_ADMIN },
      });
      if (superAdminCount <= 1) {
        return res.status(400).json({
          message: "Cannot delete the last Super Admin account",
        });
      }
    }

    await prisma.user.delete({ where: { id } });

    res.json({ message: "User deleted successfully" });
  } catch (error) {
    console.error("Error deleting user:\n", error);
    res.status(500).json({ message: "Internal server error" });
  }
};
