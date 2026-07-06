"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.changePassword = exports.updateProfile = exports.getUserProfile = exports.decodeAccessToken = exports.refreshAccessToken = exports.signout = exports.signin = exports.signup = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const bcrypt_1 = __importDefault(require("bcrypt"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const prisma_1 = require("../../lib/prisma");
const user_1 = require("../../lib/user");
const cookieOptions = () => {
    const isProduction = process.env.NODE_ENV === "production";
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        path: "/",
    };
};
const signup = async (req, res) => {
    const { email, password, name, phone } = req.body;
    const existingUser = await prisma_1.prisma.user.findUnique({ where: { email } });
    if (existingUser) {
        return res.status(409).json({ message: "User already exists" });
    }
    const hashedPassword = await bcrypt_1.default.hash(password, +process.env.BCRYPT_SALT_ROUNDS);
    try {
        const user = await prisma_1.prisma.user.create({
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
            user: (0, user_1.omitPassword)(user),
        });
        return;
    }
    catch (error) {
        console.error("Error creating user:\n", error);
        res.status(500).json({ message: "Internal server error" });
        return;
    }
};
exports.signup = signup;
const signin = async (req, res) => {
    const { email, password } = req.body;
    const user = await prisma_1.prisma.user.findUnique({ where: { email } });
    if (!user) {
        return res.status(404).json({ message: "Invalid email or password" });
    }
    const isValidPassword = await bcrypt_1.default.compare(password, user.password);
    if (!isValidPassword) {
        return res.status(401).json({ message: "Invalid email or password" });
    }
    const userData = (0, user_1.toAuthUserPayload)(user);
    const accessToken = jsonwebtoken_1.default.sign({ ...userData }, process.env.ACCESS_TOKEN_JWT_SECRET, { expiresIn: +process.env.ACCESS_TOKEN_JWT_EXPIRY });
    const refreshToken = jsonwebtoken_1.default.sign({ userId: user.id }, process.env.REFRESH_TOKEN_JWT_SECRET, { expiresIn: +process.env.REFRESH_TOKEN_JWT_EXPIRY });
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
exports.signin = signin;
const signout = async (_req, res) => {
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
exports.signout = signout;
const refreshAccessToken = async (req, res) => {
    const refreshToken = req.cookies.refreshToken;
    if (!refreshToken) {
        return res.status(401).json({ message: "Refresh token is missing" });
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(refreshToken, process.env.REFRESH_TOKEN_JWT_SECRET);
        const user = await prisma_1.prisma.user.findUnique({
            where: { id: decoded.userId },
        });
        if (!user) {
            return res.status(401).json({ message: "Invalid refresh token" });
        }
        const userData = (0, user_1.toAuthUserPayload)(user);
        const accessToken = jsonwebtoken_1.default.sign({ ...userData }, process.env.ACCESS_TOKEN_JWT_SECRET, { expiresIn: +process.env.ACCESS_TOKEN_JWT_EXPIRY });
        const isProduction = process.env.NODE_ENV === "production";
        res
            .status(200)
            .cookie("accessToken", accessToken, {
            httpOnly: false,
            secure: isProduction,
            sameSite: isProduction ? "none" : "lax",
            path: "/",
        })
            .json({ accessToken, user: userData });
        return;
    }
    catch (error) {
        if (error instanceof Error &&
            (error.name === "TokenExpiredError" || error.name === "JsonWebTokenError")) {
            return res
                .status(401)
                .json({ message: "Invalid or expired refresh token" });
        }
        console.error("Error refreshing access token:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.refreshAccessToken = refreshAccessToken;
const decodeAccessToken = async (req, res) => {
    try {
        const user = await prisma_1.prisma.user.findUnique({
            where: { id: req.user.id },
        });
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        res.json({ user: (0, user_1.omitPassword)(user) });
    }
    catch (error) {
        console.error("Error decoding access token:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.decodeAccessToken = decodeAccessToken;
const getUserProfile = async (req, res) => {
    try {
        const user = await prisma_1.prisma.user.findUnique({
            where: { id: req.user.id },
        });
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        res.json({ user: (0, user_1.omitPassword)(user) });
    }
    catch (error) {
        console.error("Error getting user profile:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getUserProfile = getUserProfile;
const updateProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const { name, phone, email } = req.body;
        const updateData = {};
        if (name !== undefined)
            updateData.name = name;
        if (phone !== undefined)
            updateData.phone = phone || null;
        if (email !== undefined) {
            const existing = await prisma_1.prisma.user.findUnique({ where: { email } });
            if (existing && existing.id !== userId) {
                return res.status(409).json({ message: "Email already in use" });
            }
            updateData.email = email;
        }
        const user = await prisma_1.prisma.user.update({
            where: { id: userId },
            data: updateData,
        });
        res.json({ user: (0, user_1.omitPassword)(user) });
    }
    catch (error) {
        console.error("Error updating profile:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updateProfile = updateProfile;
const changePassword = async (req, res) => {
    try {
        const userId = req.user.id;
        const { oldPassword, newPassword } = req.body;
        const user = await prisma_1.prisma.user.findUnique({ where: { id: userId } });
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }
        const isValid = await bcrypt_1.default.compare(oldPassword, user.password);
        if (!isValid) {
            return res.status(401).json({ message: "Current password is incorrect" });
        }
        const hashedPassword = await bcrypt_1.default.hash(newPassword, +process.env.BCRYPT_SALT_ROUNDS);
        await prisma_1.prisma.user.update({
            where: { id: userId },
            data: { password: hashedPassword },
        });
        res.json({ message: "Password updated successfully" });
    }
    catch (error) {
        console.error("Error changing password:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.changePassword = changePassword;
//# sourceMappingURL=auth.controllers.js.map