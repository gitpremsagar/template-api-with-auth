"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ChangePasswordFormSchema = exports.UpdateProfileFormSchema = exports.SigninFormSchema = exports.SignupFormSchema = void 0;
const zod_1 = require("zod");
exports.SignupFormSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8),
    name: zod_1.z.string().min(1),
    phone: zod_1.z.string().optional(),
});
exports.SigninFormSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(1),
});
exports.UpdateProfileFormSchema = zod_1.z
    .object({
    name: zod_1.z.string().min(1).optional(),
    phone: zod_1.z.string().nullable().optional(),
    email: zod_1.z.string().email().optional(),
})
    .refine((data) => data.name !== undefined || data.phone !== undefined || data.email !== undefined, {
    message: "At least one field must be provided",
});
exports.ChangePasswordFormSchema = zod_1.z.object({
    oldPassword: zod_1.z.string().min(1),
    newPassword: zod_1.z.string().min(8),
});
//# sourceMappingURL=auth.schemas.js.map