

import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { FeedPostCard, TrendingEventCard, EventShortcuts, FriendSuggestions } from '@/components/feed';
import { useAuth } from '@/hooks/useAuth';
import { getFeed } from '@/services/feed.service';
import { listMyEventShortcuts } from '@/services/event.service';
import { useFriendSuggestions, useFriendActions } from '@/hooks/useFriends';
import { createComment, deletePost, deleteComment, likePost } from '@/services/post.service';
import type { FeedItem, FriendSuggestion, EventShortcut } from '@/types/feed';
import { toast } from 'sonner';

export default function FeedPage() {
  const { user } = useAuth();
  // State now holds mixed items directly
  const { postId } = useParams();
  const navigate = useNavigate();
  const [feedItems, setFeedItems] = useState<FeedItem[]>([]);
  const [joinedEvents, setJoinedEvents] = useState<EventShortcut[]>([]);
  const { data: rawSuggestions = [], isLoading: suggestionsLoading } = useFriendSuggestions(Boolean(user));
  const { send } = useFriendActions();
  const friendSuggestions: FriendSuggestion[] = rawSuggestions.slice(0, 5).map((u) => ({
    id: u._id,
    name: u.name || u.username,
    username: u.username,
    avatarUrl: u.profilePicture ?? '',
    mutualFriends: u.mutualFriends,
  }));

  const [feedLoading, setFeedLoading] = useState(true);
  const [shortcutsLoading, setShortcutsLoading] = useState(true);

  // Fetch Data
  useEffect(() => {
    async function loadFeed() {
      setFeedLoading(true);
      try {
        setFeedItems(await getFeed({ limit: 20 }, user?.id));
      } catch (err) {
        console.error("Failed to load feed", err);
        toast.error("Failed to load feed data");
      } finally {
        setFeedLoading(false);
      }
    }

    async function loadShortcuts() {
      if (!user) {
        setShortcutsLoading(false);
        return;
      }
      setShortcutsLoading(true);
      try {
        setJoinedEvents(await listMyEventShortcuts({ id: user.id, role: user.role }));
      } catch (err) {
        console.error("Failed to load shortcuts", err);
      } finally {
        setShortcutsLoading(false);
      }
    }

    loadFeed();
    loadShortcuts();
  }, [user]);

  // Handle liking
  const handleLike = async (postId: string) => {
    if (!user) {
      toast.error("Please login to like posts");
      return;
    }
    try {
      await likePost(postId);
      setFeedItems((prev) =>
        prev.map((item) => {
          if (item.type === 'post' && item.data.id === postId) {
            const isLiked = !item.data.likedByMe;
            return {
              ...item,
              data: {
                ...item.data,
                likedByMe: isLiked,
                likes: item.data.likes + (isLiked ? 1 : -1)
              }
            };
          }
          return item;
        })
      );
    } catch (e) {
      console.error(e);
      toast.error("Failed to like post");
    }
  };

  // Handle adding comment
  const handleAddComment = async (postId: string, content: string) => {
    if (!user) {
      toast.error("Please login to comment");
      return;
    }
    try {
      const commentId = await createComment(postId, content);
      const newComment = {
        id: commentId || `temp-${Date.now()}`,
        userId: user.id,
        content: content,
        timestamp: new Date(),
        author: {
          id: user.id,
          name: user.name || '',
          avatarUrl: user.profilePicture || '',
          role: (user.role as 'volunteer' | 'manager' | 'admin') || 'volunteer'
        }
      };

      setFeedItems((prev) =>
        prev.map((item) =>
          (item.type === 'post' && item.data.id === postId)
            ? {
              ...item,
              data: {
                ...item.data,
                comments: [newComment, ...item.data.comments],
                commentCount: item.data.commentCount + 1
              }
            }
            : item
        )
      );
    } catch (e) {
      console.error(e);
      toast.error("Failed to add comment");
    }
  };

  const handleDeletePost = async (postId: string) => {
    try {
      await deletePost(postId);
      setFeedItems(prev => prev.filter(item => !(item.type === 'post' && item.data.id === postId)));
      toast.success("Post deleted successfully");
      // If we're viewing this post detail, navigate back
      if (postId === postId) {
        navigate('/feed');
      }
    } catch (e) {
      console.error(e);
      toast.error("Failed to delete post");
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await deleteComment(commentId);
      // Update feedItems by removing the deleted comment from the post
      setFeedItems(prev => prev.map(item => {
        if (item.type === 'post') {
          return {
            ...item,
            data: {
              ...item.data,
              comments: item.data.comments.filter(c => c.id !== commentId),
              commentCount: Math.max(0, item.data.commentCount - 1)
            }
          };
        }
        return item;
      }));
      toast.success("Comment deleted successfully");
    } catch (e) {
      console.error(e);
      toast.error("Failed to delete comment");
    }
  };

  const handleSendFriendRequest = async (userId: string) => {
    try {
      await send.mutateAsync(userId);
    } catch (e) {
      console.error(e);
      toast.error("Failed to send friend request");
      throw e;
    }
  };

  // Removed: if (loading) return <div className="flex justify-center p-10">Loading feed...</div>;
  // Page layout will render immediately, and each component will handle its own empty/loading state

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-7xl mx-auto px-4 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Sidebar - Event Shortcuts */}
          <aside className="hidden lg:block lg:col-span-3">
            <div className="sticky top-20">
              {user && (
                shortcutsLoading ? (
                  <div className="p-4 border rounded-lg animate-pulse bg-muted/20">Loading shortcuts...</div>
                ) : (
                  <EventShortcuts events={joinedEvents.slice(0, 5)} />
                )
              )}
            </div>
          </aside>

          {/* Main Feed */}
          <main className="lg:col-span-6 space-y-4">
            {/* Welcome Header */}
            <div className="mb-6">
              <h1 className="text-2xl font-bold">
                {user ? `Welcome back, ${user.name?.split(' ')[0] || user.username}! 👋` : 'Explore Volunteering Opportunities 🌍'}
              </h1>
              <p className="text-muted-foreground text-sm mt-1">
                {user ? "See what's happening in your volunteer community" : "Find and join impactful events in your area"}
              </p>
            </div>

            {/* Feed Items (Mixed) */}
            {feedLoading ? (
              <div className="space-y-4">
                {[1, 2, 3].map(i => (
                  <div key={i} className="h-64 border rounded-lg animate-pulse bg-muted/10" />
                ))}
              </div>
            ) : (
              feedItems.map((item, index) => {
                if (item.type === 'post') {
                  if (!user) return null;
                  return (
                    <FeedPostCard
                      key={`post-${item.data.id}`}
                      post={item.data}
                      comments={item.data.comments}
                      currentUserId={user.id}
                      currentUser={{
                        id: user.id,
                        name: user.name || '',
                        avatarUrl: user.profilePicture || ''
                      }}
                      onLike={handleLike}
                      onAddComment={handleAddComment}
                      isDetailOpen={postId === item.data.id}
                      onDetailOpenChange={(open) => {
                        if (!open) {
                          navigate('/feed');
                        }
                      }}
                      onDeletePost={handleDeletePost}
                      onDeleteComment={handleDeleteComment}
                    />
                  );
                } else {
                  return (
                    <TrendingEventCard
                      key={`trending-${item.data.id}-${index}`}
                      event={item.data}
                    />
                  );
                }
              })
            )}

            {!feedLoading && feedItems.length === 0 && (
              <div className="text-center py-12 text-muted-foreground">
                <p className="text-lg font-medium">No activity yet</p>
                <p className="text-sm">Join some events to see activity in your feed!</p>
              </div>
            )}
          </main>

          {/* Right Sidebar - Friend Suggestions */}
          <aside className="hidden lg:block lg:col-span-3">
            <div className="sticky top-20">
              {user && (
                suggestionsLoading ? (
                  <div className="p-4 border rounded-lg animate-pulse bg-muted/20">Loading suggestions...</div>
                ) : (
                  <FriendSuggestions suggestions={friendSuggestions.slice(0, 5)} onAddFriend={handleSendFriendRequest} />
                )
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
