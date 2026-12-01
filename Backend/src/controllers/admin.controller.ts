import { Request, Response } from "express";
import { Op } from "sequelize";
import {
  BusinessEntity,
  StatutoryIdentifier,
  User,
  BusinessFacility,
  BusinessPersonnel,
  DocumentVault,
  BusinessProduct,
  Certification,
  BusinessDepartmentContact,
  BusinessCommercialTerms,
  BusinessTradeLogistics,
  BusinessBankingDetails,
  BusinessComplianceDeclarations,
  BusinessManufacturingCapability,
  BusinessServiceCapability,
  BusinessOperatingProfile,
  VendorBusinessType,
  VendorCategory,
  VendorSubcategory,
  AuditLog,
} from "../models/index.js";
import { recordAuditLog } from "../services/audit.service.js";
import { createNotification } from "../services/notification.service.js";
import { GstinAdapter, GstinAdapterError } from "../adapters/gstin.adapter.js";
import { sendSuccess, sendError } from "../utils/apiResponse.js";
import { parsePagination, buildPaginationMeta } from "../utils/pagination.js";
import {
  getGradeAndRisk,
  computeAndSaveBusinessTrustScore,
} from "../services/scoring.service.js";

// ─── Helper: Score se Badge nikaalna (Docs Section 2 Matrix ke mutabiq)
function getBadge(score: number): "Platinum" | "Gold" | "Silver" | "Verified" | "Under Review" {
  if (score >= 90) return "Platinum";
  if (score >= 75) return "Gold";
  if (score >= 60) return "Silver";
  if (score >= 40) return "Verified";
  return "Under Review";
}

/**
 * 1. GET /api/v1/admin/verification-queue
 * Admin ko un sabhi companies ki list deta hai jinka verification pending hai.
 */
export async function getVerificationQueue(req: Request, res: Response) {
  try {
    const { page, limit, offset, hasExplicitPagination } = parsePagination(req, {
      limit: 10,
      maxLimit: 200,
    });

    const queryOptions = {
      include: [
        {
          model: StatutoryIdentifier,
          as: "statutory",
        },
        {
          model: User,
          as: "owner",
          attributes: ["id", "fullName", "email", "mobile", "designation"],
        },
        {
          model: BusinessFacility,
          as: "facilities",
        },
        {
          model: BusinessPersonnel,
          as: "keyPersonnel",
        },
        {
          model: DocumentVault,
          as: "documents",
        },
        {
          model: BusinessProduct,
          as: "products",
        },
        {
          model: Certification,
          as: "certifications",
        },
        {
          model: BusinessBankingDetails,
          as: "bankingDetails",
        },
        {
          model: BusinessCommercialTerms,
          as: "commercialTerms",
        },
        {
          model: BusinessManufacturingCapability,
          as: "manufacturingCapability",
        },
      ],
      where: {
        [Op.or]: [
          { verificationStatus: { [Op.in]: ["pending_verification", "Pending", "Under Review", "registered"] } },
          { verified: false },
        ],
      },
      order: [["updatedAt", "DESC"]] as [string, string][],
    };

    if (hasExplicitPagination) {
      const { count, rows } = await BusinessEntity.findAndCountAll({
        ...queryOptions,
        distinct: true,
        col: "id",
        limit,
        offset,
      });

      return sendSuccess(res, {
        total: count,
        queue: rows,
        pagination: buildPaginationMeta(count, page, limit),
      });
    }

    const queue = await BusinessEntity.findAll(queryOptions);

    return sendSuccess(res, {
      total: queue.length,
      queue,
      pagination: buildPaginationMeta(queue.length, 1, queue.length || limit),
    });
  } catch (error: any) {
    console.error("Get Verification Queue Error:", error);
    return sendError(
      res,
      error?.message || "Failed to fetch verification queue",
      500,
      "ERR_INTERNAL_SERVER"
    );
  }
}

/**
 * 2. GET /api/v1/admin/vendors
 * All vendors directory for admin
 */
export async function getAllVendors(req: Request, res: Response) {
  try {
    const { page, limit, offset, search, hasExplicitPagination } = parsePagination(req, {
      limit: 10,
      maxLimit: 200,
    });

    const where: Record<string | symbol, unknown> = {};
    if (search) {
      where[Op.or] = [
        { name: { [Op.like]: `%${search}%` } },
        { legalName: { [Op.like]: `%${search}%` } },
        { city: { [Op.like]: `%${search}%` } },
      ];
    }

    const queryOptions = {
      where,
      include: [
        { model: StatutoryIdentifier, as: "statutory" },
        { model: User, as: "owner", attributes: ["id", "fullName", "email", "mobile", "designation"] },
        { model: BusinessBankingDetails, as: "bankingDetails" },
        { model: Certification, as: "certifications" },
        { model: BusinessProduct, as: "products" },
        { model: DocumentVault, as: "documents" },
        { model: BusinessFacility, as: "facilities" },
        { model: BusinessManufacturingCapability, as: "manufacturingCapability" },
      ],
      order: [["updatedAt", "DESC"]] as [string, string][],
    };

    const result = hasExplicitPagination
      ? await BusinessEntity.findAndCountAll({
          ...queryOptions,
          distinct: true,
          col: "id",
          limit,
          offset,
        })
      : {
          rows: await BusinessEntity.findAll(queryOptions),
          count: 0,
        };

    const vendors = result.rows;
    const total = hasExplicitPagination ? result.count : vendors.length;

    // Auto-refresh legacy or uncalculated verified vendors (e.g. propack with initial 40.00 score or 'Under Review' badge)
    for (const v of vendors) {
      if (v.verified && (Number(v.score) <= 40 || v.badge === "Under Review")) {
        try {
          const rescore = await computeAndSaveBusinessTrustScore(v.id);
          if (rescore) {
            v.score = rescore.score;
            v.level = rescore.level;
            v.badge = rescore.badge;
          }
        } catch (err) {
          console.error(`Rescore error for vendor id ${v.id}:`, err);
        }
      }
    }

    return sendSuccess(res, {
      total,
      vendors,
      pagination: hasExplicitPagination
        ? buildPaginationMeta(total, page, limit)
        : buildPaginationMeta(total, 1, total || limit),
    });
  } catch (error: any) {
    console.error("Get All Vendors Error:", error);
    return sendError(
      res,
      error?.message || "Failed to fetch vendors",
      500,
      "ERR_INTERNAL_SERVER"
    );
  }
}

/**
 * 3. GET /api/v1/admin/vendors/:businessId
 * Detailed single vendor audit dossier
 */
export async function getVendorDetailForAdmin(req: Request, res: Response) {
  try {
    const { businessId } = req.params;
    const bId = Number(businessId);
    if (!bId || isNaN(bId)) {
      return sendError(res, "Invalid businessId parameter", 400, "ERR_INVALID_ID");
    }

    const business = await BusinessEntity.findByPk(bId, {
      include: [
        { model: StatutoryIdentifier, as: "statutory" },
        { model: User, as: "owner", attributes: ["id", "fullName", "email", "mobile", "designation"] },
        { model: BusinessFacility, as: "facilities" },
        { model: BusinessPersonnel, as: "keyPersonnel" },
        { model: DocumentVault, as: "documents" },
        { model: BusinessProduct, as: "products" },
        { model: Certification, as: "certifications" },
        { model: BusinessDepartmentContact, as: "departmentContacts" },
        { model: BusinessCommercialTerms, as: "commercialTerms" },
        { model: BusinessTradeLogistics, as: "tradeLogistics" },
        { model: BusinessBankingDetails, as: "bankingDetails" },
        { model: BusinessComplianceDeclarations, as: "complianceDeclarations" },
        { model: BusinessManufacturingCapability, as: "manufacturingCapability" },
        { model: BusinessServiceCapability, as: "serviceCapability" },
        { model: BusinessOperatingProfile, as: "operatingProfile" },
        { model: VendorBusinessType, as: "vendorBusinessTypes" },
        { model: VendorCategory, as: "vendorCategories" },
        { model: VendorSubcategory, as: "vendorSubcategories" },
      ],
    });

    if (!business) {
      return sendError(res, "Vendor business not found", 404, "ERR_NOT_FOUND");
    }

    if (Number(business.score) === 0) {
      await computeAndSaveBusinessTrustScore(business.id);
      await business.reload();
    }

    return sendSuccess(res, { business });
  } catch (error) {
    console.error("Get Vendor Detail Error:", error);
    return sendError(res, "Failed to fetch vendor detail", 500, "ERR_INTERNAL_SERVER");
  }
}

/**
 * 2. PATCH /api/v1/admin/verify-statutory/:businessId
 * Admin kisi vendor ke GSTIN ko APPROVE ya REJECT karta hai.
 * URL me businessId aayegi: PATCH /api/v1/admin/verify-statutory/1
 */
export async function verifyStatutory(req: Request, res: Response) {
  try {
    // ── businessId URL parameters se lo ─────────────────────────────────────
    const { businessId: rawBusinessId } = req.params;

    if (!rawBusinessId) {
      return sendError(
        res,
        "Business ID is required in URL parameter (e.g. /verify-statutory/1).",
        400,
        "ERR_MISSING_BUSINESS_ID"
      );
    }

    const businessId = Number(rawBusinessId);
    if (isNaN(businessId) || businessId <= 0) {
      return sendError(res, "Invalid business ID provided in URL.", 400, "ERR_INVALID_BUSINESS_ID");
    }

    // ── Decision check karo (APPROVED, REJECTED, ACTION_REQUIRED) ───────────
    const { decision, notes, tierLevel, assignedBadge } = req.body;
    const normalizedDecision = decision?.toString().toUpperCase();

    if (!["APPROVED", "REJECTED", "ACTION_REQUIRED"].includes(normalizedDecision)) {
      return sendError(
        res,
        "Decision must be either 'APPROVED', 'REJECTED', or 'ACTION_REQUIRED'.",
        400,
        "ERR_INVALID_DECISION"
      );
    }

    // ── 1. Company dhoondo ──────────────────────────────────────────────────
    const business = await BusinessEntity.findByPk(businessId);
    if (!business) {
      return sendError(res, `Business with ID ${businessId} not found.`, 404, "ERR_NOT_FOUND");
    }

    // ── 2. Us company ke Statutory IDs dhoondo (optional for ACTION_REQUIRED / REJECTED) ──
    const statutory = await StatutoryIdentifier.findOne({
      where: { businessId: business.id },
    });

    // ── 3. Agar Admin ne APPROVE kiya ───────────────────────────────────────
    if (normalizedDecision === "APPROVED") {
      if (!statutory || !statutory.gstin) {
        return sendError(
          res,
          "No GSTIN found for this business. The vendor must submit a GSTIN before it can be verified.",
          400,
          "ERR_NO_GSTIN_FOUND"
        );
      }

      // Require live captcha-based GSTN verification before final approval (no bypass)
      if (statutory.gstnStatus !== "ACTIVE") {
        return sendError(
          res,
          `GSTIN is not live-verified yet (current status: ${statutory.gstnStatus || "PENDING"}). Please verify GSTIN with live GSTN Captcha first before final approval.`,
          400,
          "ERR_GSTIN_NOT_LIVE_VERIFIED"
        );
      }

      // B. Mark Business as Verified
      business.verified = true;
      business.verificationStatus = "Verified";
      business.lastAudited = new Date();
      await business.save();

      // C. Unified Scoring Engine: Calculate full score across all 7 dimensions
      const computed = await computeAndSaveBusinessTrustScore(business.id);
      const newScore = computed?.score || 78;
      const newLevel = tierLevel ? Number(tierLevel) : (computed?.level || 2);
      const newBadge =
        assignedBadge && assignedBadge !== "Under Review"
          ? assignedBadge
          : (computed?.badge || getBadge(newScore));
      const { grade, risk } = getGradeAndRisk(newScore);

      business.score = newScore;
      business.level = newLevel;
      business.badge = newBadge;
      await business.save();

      await recordAuditLog({
        req,
        action: "VERIFY_STATUTORY",
        targetType: "BUSINESS",
        targetId: business.id,
        companyName: business.legalName || business.name,
        summary: notes || `GSTIN ${statutory.gstin} approved (${newScore}/100, ${newBadge} Badge).`,
        metadata: { decision: "APPROVED", gstin: statutory.gstin, score: newScore, badge: newBadge, level: newLevel },
      });

      await createNotification({
        userId: business.ownerUserId,
        businessId: business.id,
        type: "VERIFICATION",
        title: "Statutory Verification Approved",
        message: `Your GSTIN (${statutory.gstin}) and profile have been verified! Trust Score: ${newScore}/100 (${newBadge} Badge).`,
        actionTab: "score",
      });

      return sendSuccess(res, {
        message: "GSTIN verified successfully by Admin. Trust Score and Verification Level updated!",
        businessId: business.id,
        companyName: business.name,
        gstin: statutory.gstin,
        pan: statutory.pan,
        gstnStatus: statutory.gstnStatus,
        updatedTrustScore: newScore,
        updatedLevel: newLevel,
        badge: newBadge,
        grade,
        riskLevel: risk,
        notes: notes || "Approved by Admin after verification.",
      });
    }

    // ── 4. Agar Admin ne Clarification / Action Required maanga ──────────────
    if (normalizedDecision === "ACTION_REQUIRED") {
      const gstinValue = statutory?.gstin || null;
      business.verificationStatus = "action_required";
      await business.save();

      await recordAuditLog({
        req,
        action: "VERIFY_STATUTORY",
        targetType: "BUSINESS",
        targetId: business.id,
        companyName: business.legalName || business.name,
        summary:
          notes ||
          (gstinValue
            ? `Clarification requested for GSTIN ${gstinValue}.`
            : "Clarification requested for pending GSTIN and Step 2 documents."),
        metadata: { decision: "ACTION_REQUIRED", gstin: gstinValue },
      });

      await createNotification({
        userId: business.ownerUserId,
        businessId: business.id,
        type: "VERIFICATION",
        title: "Clarification Required on Verification",
        message:
          notes ||
          (gstinValue
            ? `Auditor requested additional clarification or documents for GSTIN ${gstinValue}.`
            : "Please submit your GSTIN and Step 2 verification documents."),
        actionTab: "documents",
      });

      return sendSuccess(res, {
        message: "Clarification requested. Vendor alerted with action required instructions.",
        businessId: business.id,
        companyName: business.name,
        gstin: gstinValue,
        verificationStatus: "action_required",
        notes: notes || "Auditor requested additional documentation or clarification.",
      });
    }

    // ── 5. Agar Admin ne REJECT kiya ────────────────────────────────────────
    const rejectedGstin = statutory?.gstin || null;
    if (statutory) {
      statutory.gstnStatus = "INVALID";
      await statutory.save();
    }

    business.verified = false;
    business.verificationStatus = "Rejected";
    await business.save();

    await recordAuditLog({
      req,
      action: "VERIFY_STATUTORY",
      targetType: "BUSINESS",
      targetId: business.id,
      companyName: business.legalName || business.name,
      summary:
        notes ||
        (rejectedGstin
          ? `GSTIN ${rejectedGstin} rejected.`
          : "Vendor verification rejected."),
      metadata: { decision: "REJECTED", gstin: rejectedGstin },
    });

    await createNotification({
      userId: business.ownerUserId,
      businessId: business.id,
      type: "VERIFICATION",
      title: "Statutory Verification Rejected",
      message:
        notes ||
        (rejectedGstin
          ? `Verification for GSTIN ${rejectedGstin} was rejected. Please review and resubmit.`
          : "Your vendor verification was rejected. Please review your profile and resubmit."),
      actionTab: "profile",
    });

    return sendSuccess(res, {
      message: "Vendor verification rejected by Admin.",
      businessId: business.id,
      companyName: business.name,
      gstin: rejectedGstin,
      gstnStatus: statutory ? "INVALID" : null,
      notes: notes || "Rejected due to incomplete or non-compliant statutory records.",
    });
  } catch (error) {
    console.error("Verify Statutory Error:", error);
    return sendError(res, "Failed to verify statutory details", 500, "ERR_INTERNAL_SERVER");
  }
}

/**
 * 4. PATCH /api/v1/admin/documents/:docId/review
 * Review individual document in vault (VERIFIED, REJECTED, ACTION_REQUIRED)
 */
export async function reviewDocument(req: Request, res: Response) {
  try {
    const { docId } = req.params;
    const documentId = Number(docId);
    if (!documentId || isNaN(documentId)) {
      return sendError(res, "Invalid document ID", 400, "ERR_INVALID_ID");
    }

    const { status, rejectionReason, auditorNotes } = req.body;
    const normalizedStatus = status?.toString().toUpperCase();

    if (!["VERIFIED", "REJECTED", "ACTION_REQUIRED", "PENDING"].includes(normalizedStatus)) {
      return sendError(res, "Invalid document status", 400, "ERR_INVALID_STATUS");
    }

    const doc = await DocumentVault.findByPk(documentId);
    if (!doc) {
      return sendError(res, "Document not found in vault", 404, "ERR_NOT_FOUND");
    }

    doc.status = normalizedStatus as any;
    doc.rejectionReason = rejectionReason || auditorNotes || null;
    doc.verifierName = req.user?.fullName || "Verification Auditor";
    doc.verifiedBy = req.user?.id || null;
    doc.verifiedAt = new Date();
    await doc.save();

    await recordAuditLog({
      req,
      action: "REVIEW_DOCUMENT",
      targetType: "DOCUMENT",
      targetId: doc.id,
      summary: `Document "${doc.fileName}" marked as ${normalizedStatus}.${rejectionReason || auditorNotes ? ` Notes: ${rejectionReason || auditorNotes}` : ""}`,
      metadata: { businessId: doc.businessId, status: normalizedStatus, categoryKey: doc.categoryKey },
    });

    const docBusiness = await BusinessEntity.findByPk(doc.businessId, { attributes: ["id", "ownerUserId"] });
    if (docBusiness?.ownerUserId) {
      await createNotification({
        userId: docBusiness.ownerUserId,
        businessId: docBusiness.id,
        type: "DOCUMENT",
        title: `Document ${normalizedStatus}: ${doc.fileName}`,
        message: rejectionReason || auditorNotes || `Your document "${doc.fileName}" status was updated to ${normalizedStatus}.`,
        actionTab: "documents",
      });
    }

    return sendSuccess(res, {
      message: `Document status updated to ${normalizedStatus}`,
      document: doc,
    });
  } catch (error) {
    console.error("Review Document Error:", error);
    return sendError(res, "Failed to review document", 500, "ERR_INTERNAL_SERVER");
  }
}

/**
 * 5. GET /api/v1/admin/audit-logs
 * Returns recent immutable audit trail records from audit_logs table.
 */
export async function getAuditLogs(req: Request, res: Response) {
  try {
    const { page, limit, offset, hasExplicitPagination } = parsePagination(req, {
      limit: 100,
      maxLimit: 200,
    });
    const effectiveLimit = hasExplicitPagination ? limit : 100;
    const { count, rows } = await AuditLog.findAndCountAll({
      order: [["createdAt", "DESC"]],
      limit: effectiveLimit,
      offset: hasExplicitPagination ? offset : 0,
    });

    return sendSuccess(res, {
      total: count,
      logs: rows,
      pagination: buildPaginationMeta(count, page, effectiveLimit),
    });
  } catch (error) {
    console.error("Get Audit Logs Error:", error);
    return sendError(res, "Failed to fetch audit logs", 500, "ERR_INTERNAL_SERVER");
  }
}

/**
 * 6. GET /api/v1/admin/gst/captcha
 * Fetches live GSTN portal captcha image (base64) + session cookies for Admin verification.
 */
export async function getAdminGstCaptcha(_req: Request, res: Response) {
  try {
    const data = await GstinAdapter.getCaptcha();
    return sendSuccess(res, data);
  } catch (error) {
    if (error instanceof GstinAdapterError) {
      return sendError(
        res,
        error.message,
        error.statusCode,
        "ERR_GST_CAPTCHA_FAILED",
        error.details
      );
    }
    console.error("Admin GST Captcha Error:", error);
    return sendError(res, "Failed to fetch GST captcha", 500, "ERR_INTERNAL_SERVER");
  }
}

/**
 * 7. POST /api/v1/admin/gst/verify-live
 * Verifies a GSTIN live against services.gst.gov.in using Admin-solved captcha & cookies.
 */
export async function verifyAdminGstLive(req: Request, res: Response) {
  try {
    const { businessId, gst_number, gstin, captcha, captcha_cookie, cookies } = req.body || {};

    let targetGstin = String(gst_number || gstin || "").trim().toUpperCase();
    let business: BusinessEntity | null = null;
    let statutory: StatutoryIdentifier | null = null;

    if (businessId !== undefined && businessId !== null && businessId !== "") {
      const numericId = Number(businessId);
      if (isNaN(numericId) || numericId <= 0) {
        return sendError(res, "Invalid businessId provided", 400, "ERR_INVALID_BUSINESS_ID");
      }
      business = await BusinessEntity.findByPk(numericId);
      if (!business) {
        return sendError(res, `Business with ID ${numericId} not found.`, 404, "ERR_NOT_FOUND");
      }
      statutory = await StatutoryIdentifier.findOne({ where: { businessId: business.id } });
      if (!targetGstin && statutory?.gstin) {
        targetGstin = statutory.gstin.trim().toUpperCase();
      }
    }

    if (!targetGstin) {
      return sendError(res, "GSTIN is required for live verification.", 400, "ERR_MISSING_GSTIN");
    }

    const taxpayer = await GstinAdapter.fetchTaxpayerDetails({
      gst_number: targetGstin,
      captcha,
      captcha_cookie,
      cookies,
    });

    const normalizeCompanyName = (val?: string | null) =>
      String(val || "")
        .toLowerCase()
        .replace(/\b(private|pvt|limited|ltd|llp|inc|co)\b/g, " ")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const submittedNames = [business?.legalName, business?.name]
      .map(normalizeCompanyName)
      .filter((n) => n.length >= 3);
    const liveNames = [taxpayer.legalName, taxpayer.tradeName]
      .map(normalizeCompanyName)
      .filter((n) => n.length >= 3);

    const legalNameMatches = Boolean(
      submittedNames.some((bName) =>
        liveNames.some(
          (gName) =>
            gName === bName || gName.includes(bName) || bName.includes(gName)
        )
      )
    );
    const isActive = taxpayer.status.trim().toUpperCase() === "ACTIVE";
    const gstinMatchesSubmitted = Boolean(
      !statutory?.gstin ||
        statutory.gstin.trim().toUpperCase() === taxpayer.gstin
    );
    const instantVerifiedMatch = Boolean(
      isActive && gstinMatchesSubmitted && (business ? legalNameMatches : true)
    );

    let gstnStatusUpdated = false;
    let updatedTrustScore: number | undefined = business?.score;

    if (statutory) {
      const previousStatus = statutory.gstnStatus;
      const currentPayload =
        (statutory.statutoryPayload as Record<string, unknown>) || {};
      statutory.statutoryPayload = {
        ...currentPayload,
        liveGstVerification: taxpayer,
      } as object;
      statutory.lastSyncedAt = new Date();
      if (!statutory.pan && taxpayer.pan) {
        statutory.pan = taxpayer.pan;
      }
      if (instantVerifiedMatch) {
        statutory.gstnStatus = "ACTIVE";
        gstnStatusUpdated = previousStatus !== "ACTIVE";
      }
      await statutory.save();
    }

    if (business && instantVerifiedMatch) {
      const computed = await computeAndSaveBusinessTrustScore(business.id);
      if (computed) {
        updatedTrustScore = computed.score;
      }
    }

    if (business) {
      await recordAuditLog({
        req,
        action: instantVerifiedMatch ? "GSTIN_LIVE_VERIFIED" : "GSTIN_LIVE_LOOKUP",
        targetType: "BUSINESS",
        targetId: business.id,
        companyName: business.legalName || business.name,
        summary: instantVerifiedMatch
          ? `GSTIN ${taxpayer.gstin} live-matched (${taxpayer.legalName}) and instant-activated (ACTIVE).`
          : `Admin fetched live GSTN record for ${taxpayer.gstin}: Status=${taxpayer.status}, LegalName=${taxpayer.legalName} (kept ${statutory?.gstnStatus || "PENDING"}).`,
        metadata: {
          gstin: taxpayer.gstin,
          liveStatus: taxpayer.status,
          liveLegalName: taxpayer.legalName,
          legalNameMatches,
          isActive,
          instantVerifiedMatch,
          gstnStatus: statutory?.gstnStatus || null,
        },
      });

      if (gstnStatusUpdated && business.ownerUserId) {
        await createNotification({
          userId: business.ownerUserId,
          businessId: business.id,
          type: "VERIFICATION",
          title: "GSTIN Verified & Activated",
          message: `Your GSTIN (${taxpayer.gstin}) matched official GSTN records for ${taxpayer.legalName} and is now ACTIVE.`,
          actionTab: "profile",
        });
      }
    }

    return sendSuccess(res, {
      verified: true,
      taxpayer,
      gstnStatusUpdated,
      updatedGstnStatus: statutory?.gstnStatus || null,
      updatedTrustScore: updatedTrustScore ?? null,
      comparison: {
        isActive,
        gstinMatchesSubmitted,
        legalNameMatches: business ? legalNameMatches : null,
        submittedLegalName: business?.legalName || business?.name || null,
        matched: instantVerifiedMatch,
      },
    });
  } catch (error) {
    if (error instanceof GstinAdapterError) {
      console.warn("[ADMIN GST LIVE VERIFY FAILED]:", error.statusCode, error.message);
      return sendError(
        res,
        error.message,
        error.statusCode,
        "ERR_GST_LIVE_VERIFY_FAILED",
        error.details
      );
    }
    console.error("Admin Live GST Verification Error:", error);
    return sendError(res, "Failed to verify GSTIN live", 500, "ERR_INTERNAL_SERVER");
  }
}
