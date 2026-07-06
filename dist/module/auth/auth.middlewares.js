"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireSuperAdmin = exports.requireAdmin = exports.validateAccessToken = exports.validateChangePasswordForm = exports.validateUpdateProfileForm = exports.validateSigninForm = exports.validateSignupForm = void 0;
const auth_schemas_1 = require("./auth.schemas");
const auth_schemas_2 = require("./auth.schemas");
const auth_schemas_3 = require("./auth.schemas");
const auth_schemas_4 = require("./auth.schemas");
const zod_1 = __importDefault(require("zod"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const getAccessToken = (req) => {
    const bearer = req.headers["authorization"]?.split(" ")[1];
    if (bearer)
        return bearer;
    return req.cookies?.accessToken;
};
const validateSignupForm = (req, res, next) => {
    try {
        auth_schemas_1.SignupFormSchema.parse(req.body);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            console.error("Signup Form Validation error:\n", error);
            res.status(400).json({ message: error });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateSignupForm = validateSignupForm;
const validateSigninForm = (req, res, next) => {
    try {
        auth_schemas_2.SigninFormSchema.parse(req.body);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            console.error("Signin Form Validation error:\n", error);
            res.status(400).json({ message: error });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateSigninForm = validateSigninForm;
const validateUpdateProfileForm = (req, res, next) => {
    try {
        auth_schemas_3.UpdateProfileFormSchema.parse(req.body);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            console.error("Update profile validation error:\n", error);
            res.status(400).json({ message: error.issues || "Validation failed" });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateUpdateProfileForm = validateUpdateProfileForm;
const validateChangePasswordForm = (req, res, next) => {
    try {
        auth_schemas_4.ChangePasswordFormSchema.parse(req.body);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            console.error("Change password validation error:\n", error);
            res.status(400).json({ message: error.issues || "Validation failed" });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateChangePasswordForm = validateChangePasswordForm;
const validateAccessToken = (req, res, next) => {
    const token = getAccessToken(req);
    if (!token) {
        res.status(401).json({ message: "Access token is missing" });
        return;
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(token, process.env.ACCESS_TOKEN_JWT_SECRET);
        req.user = decoded;
    }
    catch {
        res.status(401).json({ message: "Invalid token" });
        return;
    }
    next();
};
exports.validateAccessToken = validateAccessToken;
const requireAdmin = (req, res, next) => {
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
exports.requireAdmin = requireAdmin;
const requireSuperAdmin = (req, res, next) => {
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
exports.requireSuperAdmin = requireSuperAdmin;
//# sourceMappingURL=auth.middlewares.js.map