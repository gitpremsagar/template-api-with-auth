import express from "express";
import {
  listUsers,
  getUserById,
  createUser,
  updateUser,
  deleteUser,
} from "./user.controllers";
import {
  validateCreateUser,
  validateUpdateUser,
  validateListUsersQuery,
} from "./user.middlewares";
import {
  validateAccessToken,
  requireAdmin,
} from "../auth/auth.middlewares";

const router = express.Router();

router.get("/", validateAccessToken, requireAdmin, validateListUsersQuery, listUsers);
router.get("/:id", validateAccessToken, requireAdmin, getUserById);
router.post("/", validateAccessToken, requireAdmin, validateCreateUser, createUser);
router.patch("/:id", validateAccessToken, requireAdmin, validateUpdateUser, updateUser);
router.delete("/:id", validateAccessToken, requireAdmin, deleteUser);

export default router;
