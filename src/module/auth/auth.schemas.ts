import { z } from "zod";

export const SignupFormSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
  phone: z.string().optional(),
});

export const SigninFormSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const UpdateProfileFormSchema = z
  .object({
    name: z.string().min(1).optional(),
    phone: z.string().nullable().optional(),
    email: z.string().email().optional(),
  })
  .refine((data) => data.name !== undefined || data.phone !== undefined || data.email !== undefined, {
    message: "At least one field must be provided",
  });

export const ChangePasswordFormSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8),
});
