import type { Request, Response, NextFunction } from "express";
import { PostService } from "../services/post.service.ts";

export const PostController = {
    async create(req: Request, res: Response, next: NextFunction) {
        try {
            const userId = (req.user as any)._id;
            const userRole = (req.user as any).role;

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

    async getByDiscussion(req: Request, res: Response, next: NextFunction) {
        try {
            const posts = await PostService.getPostsByDiscussion(
                req.params.discussionId as string,
                { id: (req.user as any)._id.toString(), role: (req.user as any).role }
            );
            res.json({ success: true, data: posts });
        } catch (err) {
            next(err);
        }
    },

    async like(req: Request, res: Response, next: NextFunction) {
        try {
            const post = await PostService.likePost(
                (req.user as any)._id,
                req.params.postId as string,
                { id: (req.user as any)._id.toString(), role: (req.user as any).role }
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
                (req.user as any)._id,
                (req.user as any).role
            );
            res.json({ success: true, data: post });
        } catch (err) {
            next(err);
        }
    },

    async getById(req: Request, res: Response, next: NextFunction) {
        try {
            const post = await PostService.getPostById(req.params.postId as string,
                { id: (req.user as any)._id.toString(), role: (req.user as any).role });
            res.json({ success: true, data: post });
        } catch (err) {
            next(err);
        }
    }
};
