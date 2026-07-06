"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const user_controllers_1 = require("./user.controllers");
const user_middlewares_1 = require("./user.middlewares");
const auth_middlewares_1 = require("../auth/auth.middlewares");
const router = express_1.default.Router();
router.get("/", auth_middlewares_1.validateAccessToken, auth_middlewares_1.requireAdmin, user_middlewares_1.validateListUsersQuery, user_controllers_1.listUsers);
router.get("/:id", auth_middlewares_1.validateAccessToken, auth_middlewares_1.requireAdmin, user_controllers_1.getUserById);
router.post("/", auth_middlewares_1.validateAccessToken, auth_middlewares_1.requireAdmin, user_middlewares_1.validateCreateUser, user_controllers_1.createUser);
router.patch("/:id", auth_middlewares_1.validateAccessToken, auth_middlewares_1.requireAdmin, user_middlewares_1.validateUpdateUser, user_controllers_1.updateUser);
router.delete("/:id", auth_middlewares_1.validateAccessToken, auth_middlewares_1.requireAdmin, user_controllers_1.deleteUser);
exports.default = router;
//# sourceMappingURL=user.routes.js.map