"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ListUsersQuerySchema = exports.UpdateUserSchema = exports.CreateUserSchema = void 0;
const zod_1 = require("zod");
const client_1 = require("@prisma/client");
exports.CreateUserSchema = zod_1.z.object({
    name: zod_1.z.string().min(1),
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8),
    phone: zod_1.z.string().optional(),
    userType: zod_1.z.enum([client_1.UserType.ADMIN, client_1.UserType.CUSTOMER]),
});
exports.UpdateUserSchema = zod_1.z
    .object({
    name: zod_1.z.string().min(1).optional(),
    email: zod_1.z.string().email().optional(),
    phone: zod_1.z.string().nullable().optional(),
    password: zod_1.z.string().min(8).optional(),
    userType: zod_1.z.nativeEnum(client_1.UserType).optional(),
})
    .refine((data) => data.name !== undefined ||
    data.email !== undefined ||
    data.phone !== undefined ||
    data.password !== undefined ||
    data.userType !== undefined, { message: "At least one field must be provided" });
exports.ListUsersQuerySchema = zod_1.z.object({
    userType: zod_1.z.nativeEnum(client_1.UserType).optional(),
    search: zod_1.z.string().optional(),
    page: zod_1.z.coerce.number().int().min(1).optional().default(1),
    limit: zod_1.z.coerce.number().int().min(1).max(100).optional().default(20),
});
//# sourceMappingURL=user.schemas.js.map