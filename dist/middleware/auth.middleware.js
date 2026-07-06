"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireSuperAdmin = exports.requireAdmin = exports.validateAccessToken = exports.validateChangePasswordForm = exports.validateUpdateProfileForm = exports.validateSigninForm = exports.validateSignupForm = void 0;
var auth_middlewares_1 = require("../module/auth/auth.middlewares");
Object.defineProperty(exports, "validateSignupForm", { enumerable: true, get: function () { return auth_middlewares_1.validateSignupForm; } });
Object.defineProperty(exports, "validateSigninForm", { enumerable: true, get: function () { return auth_middlewares_1.validateSigninForm; } });
Object.defineProperty(exports, "validateUpdateProfileForm", { enumerable: true, get: function () { return auth_middlewares_1.validateUpdateProfileForm; } });
Object.defineProperty(exports, "validateChangePasswordForm", { enumerable: true, get: function () { return auth_middlewares_1.validateChangePasswordForm; } });
Object.defineProperty(exports, "validateAccessToken", { enumerable: true, get: function () { return auth_middlewares_1.validateAccessToken; } });
Object.defineProperty(exports, "requireAdmin", { enumerable: true, get: function () { return auth_middlewares_1.requireAdmin; } });
Object.defineProperty(exports, "requireSuperAdmin", { enumerable: true, get: function () { return auth_middlewares_1.requireSuperAdmin; } });
//# sourceMappingURL=auth.middleware.js.map