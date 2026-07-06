import { z } from "zod";
import { UserType } from "@prisma/client";

export const CreateUserSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  phone: z.string().optional(),
  userType: z.enum([UserType.ADMIN, UserType.CUSTOMER]),
});

export const UpdateUserSchema = z
  .object({
    name: z.string().min(1).optional(),
    email: z.string().email().optional(),
    phone: z.string().nullable().optional(),
    password: z.string().min(8).optional(),
    userType: z.nativeEnum(UserType).optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.email !== undefined ||
      data.phone !== undefined ||
      data.password !== undefined ||
      data.userType !== undefined,
    { message: "At least one field must be provided" }
  );

export const ListUsersQuerySchema = z.object({
  userType: z.nativeEnum(UserType).optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});
