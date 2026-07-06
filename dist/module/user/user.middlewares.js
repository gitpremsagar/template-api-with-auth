"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateListUsersQuery = exports.validateUpdateUser = exports.validateCreateUser = void 0;
const zod_1 = __importDefault(require("zod"));
const user_schemas_1 = require("./user.schemas");
const validateCreateUser = (req, res, next) => {
    try {
        CreateUserSchema.parse(req.body);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            res.status(400).json({ message: error.issues || "Validation failed" });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateCreateUser = validateCreateUser;
const validateUpdateUser = (req, res, next) => {
    try {
        UpdateUserSchema.parse(req.body);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            res.status(400).json({ message: error.issues || "Validation failed" });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateUpdateUser = validateUpdateUser;
const validateListUsersQuery = (req, res, next) => {
    try {
        user_schemas_1.ListUsersQuerySchema.parse(req.query);
    }
    catch (error) {
        if (error instanceof zod_1.default.ZodError) {
            res.status(400).json({ message: error.issues || "Validation failed" });
            return;
        }
        res.status(500).json({ message: "Internal server error" });
        return;
    }
    next();
};
exports.validateListUsersQuery = validateListUsersQuery;
//# sourceMappingURL=user.middlewares.js.map