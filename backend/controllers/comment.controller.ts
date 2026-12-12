import type { Request, Response, NextFunction } from "express";
import { CommentService } from "../services/comment.service.ts";

export const CommentController = {
    async createComment(req: Request, res: Response, next: NextFunction) {
        try {
            const userId = req.caller!.id;
            const postId = req.params.postId as string;
            const { content } = req.body;
            console.log(userId, postId, content)
            const comment = await CommentService.createComment(userId, postId, content, req.caller!);

            return res.status(201).json({ success: true, data: comment });
        } catch (err) {
            next(err);
        }
    },

    async getComments(req: Request, res: Response, next: NextFunction) {
        try {
            const postId = req.params.postId as string;
            const comments = await CommentService.getCommentsByPost(postId, req.caller);

            return res.json({ success: true, data: comments });
        } catch (err) {
            next(err);
        }
    },

    async likeComment(req: Request, res: Response, next: NextFunction) {
        try {
            const userId = req.caller!.id;
            const commentId = req.params.commentId as string;

            const comment = await CommentService.likeComment(userId, commentId, req.caller!);

            return res.json({ success: true, data: comment });
        } catch (err) {
            next(err);
        }
    },

    async deleteComment(req: Request, res: Response, next: NextFunction) {
        try {
            const userId = req.caller!.id;
            const role = req.caller!.role;
            const commentId = req.params.commentId as string;

            const comment = await CommentService.deleteComment(commentId, userId, role);

            return res.json({ success: true, data: comment });
        } catch (err) {
            next(err);
        }
    }
};
