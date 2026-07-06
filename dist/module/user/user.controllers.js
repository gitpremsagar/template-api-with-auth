"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteUser = exports.updateUser = exports.createUser = exports.getUserById = exports.listUsers = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const bcrypt_1 = __importDefault(require("bcrypt"));
const client_1 = require("@prisma/client");
const prisma_1 = require("../../lib/prisma");
const user_1 = require("../../lib/user");
const user_schemas_1 = require("./user.schemas");
const isAdminRole = (userType) => userType === client_1.UserType.ADMIN || userType === client_1.UserType.SUPER_ADMIN;
const listUsers = async (req, res) => {
    try {
        const { userType, search, page, limit } = user_schemas_1.ListUsersQuerySchema.parse(req.query);
        const where = {};
        if (userType)
            where.userType = userType;
        if (search) {
            where.OR = [
                { name: { contains: search } },
                { email: { contains: search } },
            ];
        }
        const skip = (page - 1) * limit;
        const [users, total] = await Promise.all([
            prisma_1.prisma.user.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: "desc" },
            }),
            prisma_1.prisma.user.count({ where }),
        ]);
        res.json({
            users: users.map(user_1.omitPassword),
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        });
    }
    catch (error) {
        console.error("Error listing users:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.listUsers = listUsers;
const getUserById = async (req, res) => {
    try {
        const user = await prisma_1.prisma.user.findUnique({
            where: { id: req.params.id },
        });
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        res.json({ user: (0, user_1.omitPassword)(user) });
    }
    catch (error) {
        console.error("Error getting user:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getUserById = getUserById;
const createUser = async (req, res) => {
    try {
        const { name, email, password, phone, userType } = req.body;
        const currentUser = req.user;
        if (userType === client_1.UserType.ADMIN && currentUser.userType !== client_1.UserType.SUPER_ADMIN) {
            return res.status(403).json({
                message: "Only Super Admin can create an Admin user.",
            });
        }
        const existingUser = await prisma_1.prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            return res.status(409).json({ message: "User with this email already exists" });
        }
        const hashedPassword = await bcrypt_1.default.hash(password, +process.env.BCRYPT_SALT_ROUNDS);
        const user = await prisma_1.prisma.user.create({
            data: {
                name,
                email,
                password: hashedPassword,
                phone,
                userType,
            },
        });
        res.status(201).json({ user: (0, user_1.omitPassword)(user) });
    }
    catch (error) {
        console.error("Error creating user:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.createUser = createUser;
const updateUser = async (req, res) => {
    try {
        const { id } = req.params;
        const currentUser = req.user;
        const { name, email, phone, password, userType } = req.body;
        const targetUser = await prisma_1.prisma.user.findUnique({ where: { id } });
        if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
        }
        if (isAdminRole(targetUser.userType) &&
            currentUser.userType !== client_1.UserType.SUPER_ADMIN) {
            return res.status(403).json({
                message: "Only Super Admin can modify Admin users.",
            });
        }
        if (userType === client_1.UserType.ADMIN &&
            currentUser.userType !== client_1.UserType.SUPER_ADMIN) {
            return res.status(403).json({
                message: "Only Super Admin can promote a user to Admin.",
            });
        }
        if (email) {
            const existing = await prisma_1.prisma.user.findUnique({ where: { email } });
            if (existing && existing.id !== id) {
                return res.status(409).json({ message: "Email already in use" });
            }
        }
        const updateData = {};
        if (name !== undefined)
            updateData.name = name;
        if (email !== undefined)
            updateData.email = email;
        if (phone !== undefined)
            updateData.phone = phone;
        if (userType !== undefined)
            updateData.userType = userType;
        if (password !== undefined) {
            updateData.password = await bcrypt_1.default.hash(password, +process.env.BCRYPT_SALT_ROUNDS);
        }
        const user = await prisma_1.prisma.user.update({
            where: { id },
            data: updateData,
        });
        res.json({ user: (0, user_1.omitPassword)(user) });
    }
    catch (error) {
        console.error("Error updating user:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateUser = updateUser;
const deleteUser = async (req, res) => {
    try {
        const { id } = req.params;
        const currentUser = req.user;
        if (id === currentUser.id) {
            return res.status(400).json({ message: "You cannot delete your own account" });
        }
        const targetUser = await prisma_1.prisma.user.findUnique({ where: { id } });
        if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
        }
        if (isAdminRole(targetUser.userType) &&
            currentUser.userType !== client_1.UserType.SUPER_ADMIN) {
            return res.status(403).json({
                message: "Only Super Admin can delete Admin users.",
            });
        }
        if (targetUser.userType === client_1.UserType.SUPER_ADMIN) {
            const superAdminCount = await prisma_1.prisma.user.count({
                where: { userType: client_1.UserType.SUPER_ADMIN },
            });
            if (superAdminCount <= 1) {
                return res.status(400).json({
                    message: "Cannot delete the last Super Admin account",
                });
            }
        }
        await prisma_1.prisma.user.delete({ where: { id } });
        res.json({ message: "User deleted successfully" });
    }
    catch (error) {
        console.error("Error deleting user:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.deleteUser = deleteUser;
//# sourceMappingURL=user.controllers.js.map