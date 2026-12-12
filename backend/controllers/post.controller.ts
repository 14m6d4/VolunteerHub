import type { Request, Response, NextFunction } from "express";
import { PostService } from "../services/post.service.ts";

export const PostController = {
    async create(req: Request, res: Response, next: NextFunction) {
        try {
            const userId = req.caller!.id;
            const userRole = req.caller!.role;

            const { discussionId, eventId, content } = req.body;

            const post = await PostService.createPost({
                userId,
                userRole,
                discussionId,
                eventId,
                content,
                ...(req.file ? { file: req.file } : {})
            });

            res.status(201).json({ success: true, data: post });
        } catch (err) {
            next(err);
        }
    },

    async like(req: Request, res: Response, next: NextFunction) {
        try {
            const post = await PostService.likePost(
                req.caller!.id,
                req.params.postId as string,
                req.caller!
            );
            res.json({ success: true, data: post });
        } catch (err) {
            next(err);
        }
    },

    async delete(req: Request, res: Response, next: NextFunction) {
        try {
            const post = await PostService.deletePost(
                req.params.postId as string,
                req.caller!.id,
                req.caller!.role
            );
            res.json({ success: true, data: post });
        } catch (err) {
            next(err);
        }
    },

    async getById(req: Request, res: Response, next: NextFunction) {
        try {
            const post = await PostService.getPostById(req.params.postId as string,
                req.caller!);
            res.json({ success: true, data: post });
        } catch (err) {
            next(err);
        }
    }
};
