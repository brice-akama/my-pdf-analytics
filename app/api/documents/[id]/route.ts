// app/api/documents/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { dbPromise } from '@/app/api/lib/mongodb';
import { verifyUserFromRequest } from '@/lib/auth';
import { ObjectId } from 'mongodb';
import { checkAccess } from '@/lib/checkAccess';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    console.log("📍 GET /api/documents/:id");

    const { id } = await context.params;

    const user = await verifyUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = await dbPromise;

    // 1. Fetch document WITHOUT userId filter
    let document = null;

    if (ObjectId.isValid(id)) {
      document = await db.collection("documents").findOne({
        _id: new ObjectId(id),
      });
    }

    if (!document) {
      document = await db.collection("documents").findOne({ id });
    }

    if (!document) {
      return NextResponse.json(
        { error: "Document not found", debug: { id } },
        { status: 404 }
      );
    }

    // 2. Unified access check
    const isOwner = document.userId === user.id;

    // PATH 1: Team shared doc (workspaceId)
    let isTeamMember = false;
    if (document.sharedToTeam && document.workspaceId) {
      const profile = await db.collection('profiles').findOne({ user_id: user.id });
      const userOrgId = profile?.organization_id || user.id;

      if (userOrgId === document.workspaceId) {
        isTeamMember = true;
      } else {
        const memberRecord = await db.collection('organization_members').findOne({
          organizationId: document.workspaceId,
          $or: [{ userId: user.id }, { email: user.email }],
          status: 'active',
        });
        isTeamMember = !!memberRecord;
      }
    }

    // PATH 2: Space doc (spaceId)
    let hasSpaceAccess = false;
    if (document.belongsToSpace && document.spaceId) {
      const space = await db.collection('spaces').findOne({
        _id: new ObjectId(document.spaceId),
      });
      if (space) {
        hasSpaceAccess =
          space.userId === user.id ||
          !!space.members?.some((m: any) => m.email === user.email || m.userId === user.id);
      }
    }

    // PATH 3: Signature recipient
    const hasSignatureAccess = await db.collection('signature_requests').findOne({
      documentId: id,
      'recipient.email': user.email,
    });

    const hasAccess = isOwner || isTeamMember || hasSpaceAccess || !!hasSignatureAccess;

    if (!hasAccess) {
      return NextResponse.json(
        { error: "Access denied to this document" },
        { status: 403 }
      );
    }

        console.log('✅ Document access granted:', {
      isOwner,
      isTeamMember,
      hasSpaceAccess,
      hasSignatureAccess: !!hasSignatureAccess,
    });

    
    // ── Self-heal: some documents were saved with a wrong page count (1).
    // pageDimensions comes straight from the PDF's page list, so its length is the real count.
    try {
      const realPageCount = Array.isArray(document.pageDimensions) ? document.pageDimensions.length : 0;
      if (realPageCount > 0 && realPageCount !== document.numPages) {
        document.numPages = realPageCount;
        await db.collection('documents').updateOne(
          { _id: document._id },
          { $set: { numPages: realPageCount } }
        );
      }
    } catch (err) {
      console.error('Page count self-heal failed (non-fatal):', err);
    }

    // 3. Return document
    return NextResponse.json({
      success: true,
      document: {
        _id: document._id.toString(),
        filename: document.originalFilename || document.filename,
        originalFilename: document.originalFilename,
        originalFormat: document.originalFormat,
        mimeType: document.mimeType,
        size: document.size,
        pdfSize: document.pdfSize,
        numPages: document.numPages,
        wordCount: document.wordCount,
        charCount: document.charCount,
        pageDimensions: document.pageDimensions || [], 
        summary: document.summary,
        isTemplate: document.isTemplate || false,
        isSample: document.isSample || false,
        scannedPdf: document.scannedPdf,
        cloudinaryOriginalUrl: document.cloudinaryOriginalUrl,
        cloudinaryPdfUrl: document.cloudinaryPdfUrl,
                storage: document.storage || 'cloudinary',
        extractedText: document.extractedText,
        notes: document.notes || "",
        ownerEmail: user.email || "",
        analytics: {
          healthScore: document.analytics?.healthScore || 0,
          readabilityScore: document.analytics?.readabilityScore || 0,
          sentimentScore: document.analytics?.sentimentScore || 0,
          errorCounts: document.analytics?.errorCounts || {},
          topKeywords: document.analytics?.keywords?.slice(0, 10) || [],
          language: document.analytics?.language || "en",
          formalityLevel: document.analytics?.formalityLevel || "neutral",
        },
        tracking: {
          views: document.tracking?.views || 0,
          uniqueVisitors: document.tracking?.uniqueVisitors?.length || 0,
          downloads: document.tracking?.downloads || 0,
          shares: document.tracking?.shares || 0,
          lastViewed: document.tracking?.lastViewed || null,
        },
        tags: document.tags || [],
        folder: document.folder || null,
        starred: document.starred || false,
        archived: document.archived || false,
        isPublic: document.isPublic || false,
        sharedWith: document.sharedWith || [],
        shareLinks: document.shareLinks || [],
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
        lastAnalyzedAt: document.lastAnalyzedAt,
        lastAccessedAt: document.lastAccessedAt,
      },
    });
  } catch (error: any) {
    console.error("❌ Fetch document error:", error);
    return NextResponse.json(
      {
        error: "Failed to fetch document",
        details: error.message,
      },
      { status: 500 }
    );
  }
}

// ✅ PATCH - Update document metadata
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    // Await params (your requested logic)
    const { id } = await context.params;

    // Verify user
    const user = await verifyUserFromRequest(request);
    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Validate document ID
    if (!ObjectId.isValid(id)) {
      return NextResponse.json(
        { error: "Invalid document ID" },
        { status: 400 }
      );
    }

    const body = await request.json();
    const {
      notes,
      tags,
      folder,
      starred,
      archived,
      isPublic,
      sharedWith,
      originalFilename,
    } = body;

    const db = await dbPromise;
    const documentId = new ObjectId(id);

    // Verify document ownership
    const document = await db.collection("documents").findOne({
      _id: documentId,
      userId: user.id,
    });

    if (!document) {
      return NextResponse.json(
        { error: "Document not found" },
        { status: 404 }
      );
    }

        if (archived === false && document.archived) {
      const access = await checkAccess(request);
      if (!access.ok) return access.response;
      const count = await db.collection("documents").countDocuments({ userId: user.id, archived: { $ne: true } });
      if (access.limits.maxDocuments !== -1 && count >= access.limits.maxDocuments) {
        return NextResponse.json({ error: "Document limit reached" }, { status: 403 });
      }
      if (!document.sourceDocumentId && !document.belongsToSpace) {
        await db.collection("users").updateOne(
          { _id: new ObjectId(user.id) },
          { $inc: { totalStorageUsedBytes: document.size || 0 } }
        );
      }
    }

    // Build update fields
    const updateFields: any = { updatedAt: new Date() };

    if (notes !== undefined) updateFields.notes = notes;
    if (tags !== undefined) updateFields.tags = tags;
    if (folder !== undefined) updateFields.folder = folder;
    if (starred !== undefined) updateFields.starred = starred;
    if (archived !== undefined) updateFields.archived = archived;
    if (isPublic !== undefined) updateFields.isPublic = isPublic;
    if (sharedWith !== undefined) updateFields.sharedWith = sharedWith;
    if (originalFilename !== undefined)
      updateFields.originalFilename = originalFilename;

    // Update document
    const result = await db.collection("documents").updateOne(
      { _id: documentId },
      { $set: updateFields }
    );

    if (result.matchedCount === 0) {
      return NextResponse.json(
        { error: "Document not found" },
        { status: 404 }
      );
    }

    // Log update
    await db.collection("analytics_logs").insertOne({
      documentId: id,
      action: "document_updated",
      userId: user.id,
      updatedFields: Object.keys(updateFields),
      timestamp: new Date(),
      userAgent: request.headers.get("user-agent"),
      ip:
        request.headers.get("x-forwarded-for") ||
        request.headers.get("x-real-ip"),
    });

    // Fetch updated document
    const updatedDocument = await db.collection("documents").findOne({
      _id: documentId,
    });

    return NextResponse.json({
      success: true,
      message: "Document updated successfully",
      document: {
        _id: updatedDocument?._id.toString(),
        notes: updatedDocument?.notes,
        tags: updatedDocument?.tags,
        folder: updatedDocument?.folder,
        starred: updatedDocument?.starred,
        archived: updatedDocument?.archived,
        isPublic: updatedDocument?.isPublic,
        sharedWith: updatedDocument?.sharedWith,
        originalFilename: updatedDocument?.originalFilename,
        updatedAt: updatedDocument?.updatedAt,
      },
    });
  } catch (error) {
    console.error("❌ Update document error:", error);
    return NextResponse.json(
      {
        error: "Failed to update document",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}


// ✅ DELETE - Delete document and cleanup
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;

    const user = await verifyUserFromRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid document ID" }, { status: 400 });
    }

    const db = await dbPromise;
    const documentId = new ObjectId(id);

    // Verify document exists + belongs to user
    const document = await db.collection("documents").findOne({
      _id: documentId,
      userId: user.id,
    });

    if (!document) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    // ✅ Use 'archived' field (matching your existing logic)
    await db.collection("documents").updateOne(
      { _id: documentId },
      { 
        $set: { 
          archived: true,        // Use archived, not deleted
          archivedAt: new Date(),
          updatedAt: new Date()
        } 
      }
    );

        await db.collection("shares").updateMany(
      { documentId },
      { $set: { active: false, deactivatedAt: new Date(), deactivationReason: "Document deleted" } }
    );
    if (!document.archived && !document.sourceDocumentId && !document.belongsToSpace) {
      await db.collection("users").updateOne(
        { _id: new ObjectId(user.id) },
        { $inc: { totalStorageUsedBytes: -(document.size || 0) } }
      );
    }

    // Log deletion
    await db.collection("analytics_logs").insertOne({
      documentId: id,
      action: "document_archived",
      userId: user.id,
      documentInfo: {
        filename: document.originalFilename || document.filename,
        format: document.originalFormat,
        size: document.size,
      },
      timestamp: new Date(),
      userAgent: request.headers.get("user-agent"),
      ip: request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip"),
    });

    return NextResponse.json({
      success: true,
      message: "Document moved to archive",
      deletedDocument: {
        id: document._id.toString(),
        filename: document.originalFilename || document.filename,
      },
    });
  } catch (error) {
    console.error("❌ Archive document error:", error);
    return NextResponse.json(
      {
        error: "Failed to archive document",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}