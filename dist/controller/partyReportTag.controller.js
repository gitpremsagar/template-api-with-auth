"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assignPartiesToTag = exports.getTagDistributors = exports.deletePartyReportTag = exports.updatePartyReportTag = exports.getPartyReportTagById = exports.getPartyReportTags = exports.createPartyReportTag = void 0;
const prisma_1 = require("../lib/prisma");
const createPartyReportTag = async (req, res) => {
    try {
        const { name, sortOrder = 0, headerColor = "#22c55e" } = req.body;
        const existingTag = await prisma_1.prisma.partyReportTag.findFirst({
            where: { name },
        });
        if (existingTag) {
            return res.status(409).json({ message: "Party report tag with this name already exists" });
        }
        const partyReportTag = await prisma_1.prisma.partyReportTag.create({
            data: { name, sortOrder, headerColor },
        });
        res.status(201).json({ partyReportTag });
    }
    catch (error) {
        console.error("Error creating party report tag:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.createPartyReportTag = createPartyReportTag;
const getPartyReportTags = async (req, res) => {
    try {
        const { page = 1, limit = 100, search } = req.query;
        const pageNum = Number(page) || 1;
        const limitNum = Number(limit) || 100;
        const skip = (pageNum - 1) * limitNum;
        const where = {};
        if (search) {
            where.name = { contains: search, mode: "insensitive" };
        }
        const [partyReportTags, total] = await Promise.all([
            prisma_1.prisma.partyReportTag.findMany({
                where,
                skip,
                take: limitNum,
                orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                include: {
                    _count: { select: { CustomerDetails: true } },
                },
            }),
            prisma_1.prisma.partyReportTag.count({ where }),
        ]);
        const totalPages = Math.ceil(total / limitNum);
        res.json({
            partyReportTags,
            pagination: {
                page: pageNum,
                limit: limitNum,
                total,
                totalPages,
                hasNext: pageNum < totalPages,
                hasPrev: pageNum > 1,
            },
        });
    }
    catch (error) {
        console.error("Error fetching party report tags:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getPartyReportTags = getPartyReportTags;
const getPartyReportTagById = async (req, res) => {
    try {
        const { id } = req.params;
        const partyReportTag = await prisma_1.prisma.partyReportTag.findUnique({
            where: { id },
            include: {
                _count: { select: { CustomerDetails: true } },
            },
        });
        if (!partyReportTag) {
            return res.status(404).json({ message: "Party report tag not found" });
        }
        res.json({ partyReportTag });
    }
    catch (error) {
        console.error("Error fetching party report tag:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getPartyReportTagById = getPartyReportTagById;
const updatePartyReportTag = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, sortOrder, headerColor } = req.body;
        const existingTag = await prisma_1.prisma.partyReportTag.findUnique({
            where: { id },
        });
        if (!existingTag) {
            return res.status(404).json({ message: "Party report tag not found" });
        }
        if (name && name !== existingTag.name) {
            const duplicateTag = await prisma_1.prisma.partyReportTag.findFirst({
                where: { name },
            });
            if (duplicateTag) {
                return res.status(409).json({ message: "Party report tag with this name already exists" });
            }
        }
        const partyReportTag = await prisma_1.prisma.partyReportTag.update({
            where: { id },
            data: {
                ...(name !== undefined ? { name } : {}),
                ...(sortOrder !== undefined ? { sortOrder } : {}),
                ...(headerColor !== undefined ? { headerColor } : {}),
            },
            include: {
                _count: { select: { CustomerDetails: true } },
            },
        });
        res.json({ partyReportTag });
    }
    catch (error) {
        console.error("Error updating party report tag:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.updatePartyReportTag = updatePartyReportTag;
const deletePartyReportTag = async (req, res) => {
    try {
        const { id } = req.params;
        const existingTag = await prisma_1.prisma.partyReportTag.findUnique({
            where: { id },
            include: { _count: { select: { CustomerDetails: true } } },
        });
        if (!existingTag) {
            return res.status(404).json({ message: "Party report tag not found" });
        }
        if (existingTag._count.CustomerDetails > 0) {
            return res.status(400).json({
                message: "Cannot delete tag as it is assigned to existing distributors",
            });
        }
        await prisma_1.prisma.partyReportTag.delete({
            where: { id },
        });
        res.json({ message: "Party report tag deleted successfully" });
    }
    catch (error) {
        console.error("Error deleting party report tag:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.deletePartyReportTag = deletePartyReportTag;
const getTagDistributors = async (req, res) => {
    try {
        const { id } = req.params;
        const partyReportTag = await prisma_1.prisma.partyReportTag.findUnique({
            where: { id },
            include: {
                CustomerDetails: {
                    select: {
                        id: true,
                        dbUserId: true,
                        dbName: true,
                        area: true,
                        state: true,
                    },
                    orderBy: { dbName: "asc" },
                },
            },
        });
        if (!partyReportTag) {
            return res.status(404).json({ message: "Party report tag not found" });
        }
        res.json({
            tag: {
                id: partyReportTag.id,
                name: partyReportTag.name,
            },
            distributors: partyReportTag.CustomerDetails.map((cd) => ({
                customerDetailId: cd.id,
                customerId: cd.dbUserId,
                dbName: cd.dbName,
                area: cd.area,
                state: cd.state,
            })),
        });
    }
    catch (error) {
        console.error("Error fetching tag distributors:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.getTagDistributors = getTagDistributors;
const assignPartiesToTag = async (req, res) => {
    try {
        const { id } = req.params;
        const { customerIds } = req.body;
        const tag = await prisma_1.prisma.partyReportTag.findUnique({ where: { id } });
        if (!tag) {
            return res.status(404).json({ message: "Party report tag not found" });
        }
        const uniqueCustomerIds = [...new Set(customerIds)];
        if (uniqueCustomerIds.length > 0) {
            const customers = await prisma_1.prisma.user.findMany({
                where: { id: { in: uniqueCustomerIds }, userType: "CUSTOMER" },
                select: { id: true, CustomerDetail: { select: { id: true }, take: 1 } },
            });
            if (customers.length !== uniqueCustomerIds.length) {
                return res.status(400).json({ message: "One or more distributors not found" });
            }
            const missingDetail = customers.some((c) => c.CustomerDetail.length === 0);
            if (missingDetail) {
                return res.status(400).json({ message: "One or more distributors have no customer detail" });
            }
        }
        await prisma_1.prisma.$transaction(async (tx) => {
            await tx.customerDetail.updateMany({
                where: { partyReportTagId: id, dbUserId: { notIn: uniqueCustomerIds } },
                data: { partyReportTagId: null },
            });
            if (uniqueCustomerIds.length > 0) {
                await tx.customerDetail.updateMany({
                    where: { dbUserId: { in: uniqueCustomerIds } },
                    data: { partyReportTagId: id },
                });
            }
        });
        const assignedCount = await prisma_1.prisma.customerDetail.count({
            where: { partyReportTagId: id },
        });
        res.json({
            message: "Parties assigned successfully",
            assignedCount,
        });
    }
    catch (error) {
        console.error("Error assigning parties to tag:\n", error);
        res.status(500).json({ message: "Internal server error" });
    }
};
exports.assignPartiesToTag = assignPartiesToTag;
//# sourceMappingURL=partyReportTag.controller.js.map