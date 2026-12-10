import { useState, useMemo, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, X, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { formatEventDate } from '@/utils/formatDate';
import { useAuth } from '@/hooks/useAuth';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ManagerEventCard } from '@/components/event/manager-event-card';
import { CreateEditEventModal } from '@/components/event/create-edit-event-modal';
import { ManageMembersModal } from '@/components/event/manage-members-modal';
import { EventReportsDialog } from '@/components/event/event-reports-dialog';
import type { Event, EventFilters, User } from '@/types/event';
import {
  getEvents,
  createEvent,
  updateEvent,
  deleteEvent,
  getEventRegistrations,
  approveRegistration,
  rejectRegistration,
  kickMember,
  completeEvent,
} from '@/services/event.service';



export const ManagerEventDashboard = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  // ?reports=<eventId> opens that event's reports, e.g. from a report notification.
  const [searchParams, setSearchParams] = useSearchParams();
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<EventFilters>({
    searchQuery: '',
    sortBy: 'date',
    selectedTags: [],
  });

  // Modal states
  const [createEditModalOpen, setCreateEditModalOpen] = useState(false);
  const [manageMembersModalOpen, setManageMembersModalOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [eventToDelete, setEventToDelete] = useState<Event | null>(null);

  // Registration mapping for selected event
  // Maps userId -> registrationId for actions
  const [registrationMap, setRegistrationMap] = useState<Record<string, string>>({});

  const fetchEvents = useCallback(async () => {
    // Without a user there is no scope to apply; never fall back to every event.
    if (!user?.id) return;
    try {
      setLoading(true);
      interface RawEvent {
        _id?: string;
        id?: string;
        title: string;
        startAt?: string;
        status?: string;
        currentMembers?: number;
        tags?: string[];
        [key: string]: unknown;
      }
      // A manager sees only the events they manage, an admin every event. The API
      // caps a page at 100, so keep reading pages until total is reached.
      const managerId = user.role === 'admin' ? undefined : user.id;
      const fetchedEvents: Event[] = [];
      for (let page = 1; ; page++) {
        const response = await getEvents({ managerId, status: 'all', page, limit: 100 });
        const items = response.items || [];
        fetchedEvents.push(...items.map((event: RawEvent) => ({
          ...event,
          date: formatEventDate(event.startAt || ''),
          managerStatus: event.status === 'pending' ? 'pending'
            : event.status === 'approved' ? 'active'
              : 'completed',
          membersCount: event.currentMembers || 0
        })));
        if (!items.length || fetchedEvents.length >= response.total) break;
      }

      setEvents(fetchedEvents);
    } catch (error) {
      console.error("Failed to fetch events:", error);
      toast.error("Failed to load events");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const allTags = useMemo(() => {
    const predefinedTags = [
      "Education", "Environment", "Health", "Community", "Technology",
      "Arts & Culture", "Sports", "Crisis Relief", "Animal Welfare",
      "Senior Care", "Child Care", "Food Security", "Housing",
      "Human Rights", "Mentorship"
    ];
    const tags = new Set<string>(predefinedTags);
    events.forEach(event => {
      (event.tags || []).forEach(tag => tags.add(tag));
    });
    return Array.from(tags).sort();
  }, [events]);

  const processedEvents = useMemo(() => {
    const filtered = events.filter(event => {
      const matchesSearch = event.title.toLowerCase().includes(filters.searchQuery.toLowerCase());
      const matchesTags = filters.selectedTags.length === 0 ||
        (event.tags || []).some(tag => filters.selectedTags.includes(tag));
      return matchesSearch && matchesTags;
    });

    filtered.sort((a, b) => {
      if (filters.sortBy === 'date') {
        return new Date(a.date).getTime() - new Date(b.date).getTime();
      } else {
        return b.membersCount - a.membersCount;
      }
    });

    return filtered;
  }, [events, filters]);

  const activeEvents = processedEvents.filter(event => !event.isPast && event.managerStatus !== 'completed' && event.managerStatus !== 'pending');
  const pendingEvents = processedEvents.filter(event => event.managerStatus === 'pending');
  const completedEvents = processedEvents.filter(event => event.managerStatus === 'completed' || (event.isPast && event.managerStatus !== 'active'));

  const handleCreateEvent = () => {
    setSelectedEvent(null);
    setCreateEditModalOpen(true);
  };

  const handleEditEvent = (event: Event) => {
    setSelectedEvent(event);
    setCreateEditModalOpen(true);
  };

  const handleSaveEvent = async (eventData: Partial<Event> & { imageFile?: File | null }) => {
    try {
      let dataToSend: FormData | Partial<Event>;
      const isMultipart = !!eventData.imageFile;

      if (isMultipart) {
        const formData = new FormData();
        (Object.keys(eventData) as (keyof typeof eventData)[]).forEach(key => {
          if (key === 'imageFile') {
            formData.append('image', eventData.imageFile!);
          } else if (key === 'tags') {
            const tags = eventData.tags || [];
            tags.forEach(tag => formData.append('tags', tag));
          } else if (key === 'image' || key === 'date') {
            // frontend-only display fields, not sent to the backend
          } else {
            const value = eventData[key];
            if (value !== undefined && value !== null) {
              formData.append(key, value.toString());
            }
          }
        });
        dataToSend = formData;
      } else {
        const rest = { ...eventData } as Partial<Event>;
        delete rest.date;
        dataToSend = rest;
      }

      if (selectedEvent) {
        await updateEvent(selectedEvent.id, dataToSend);
        toast.success('Event Updated', {
          description: 'Event has been updated successfully.',
        });
      } else {
        await createEvent(dataToSend);
        toast.success('Event Created', {
          description: 'Event has been created successfully.',
        });
      }
      setCreateEditModalOpen(false);
      fetchEvents();
    } catch (error) {
      console.error("Failed to save event:", error);
      toast.error("Failed to save event");
    }
  };

  const handleManageMembers = async (event: Event) => {
    setSelectedEvent(event);
    setManageMembersModalOpen(true);

    try {
      const registrationsData = await getEventRegistrations(event.id);
      const registrations = registrationsData.data || registrationsData || [];

      const newRegistrationMap: Record<string, string> = {};
      const members: User[] = [];
      const requests: User[] = [];

      interface RawRegistration {
        _id?: string;
        id?: string;
        status: string;
        isMember?: boolean;
        volunteerId?: { _id?: string; id?: string; name: string; username?: string; email: string };
      }
      registrations.forEach((reg: RawRegistration) => {
        if (reg.volunteerId) {
          newRegistrationMap[(reg.volunteerId._id || reg.volunteerId.id)!] = (reg._id || reg.id)!;
          const user: User = {
            id: (reg.volunteerId._id || reg.volunteerId.id)!,
            name: reg.volunteerId.name,
            username: reg.volunteerId.username || reg.volunteerId.name,
            email: reg.volunteerId.email
          };

          if (reg.isMember) {
            members.push(user);
          } else if (reg.status === 'pending') {
            requests.push(user);
          }
        }
      });

      setRegistrationMap(newRegistrationMap);

      setSelectedEvent(prev => prev ? {
        ...prev,
        members,
        requests
      } : null);

    } catch (error) {
      console.error("Failed to fetch members:", error);
      toast.error("Failed to load members, showing local data if available");
    }
  };

  const handleRemoveMember = async (userId: string) => {
    const regId = registrationMap[userId];
    if (!regId) return;
    try {
      await kickMember(regId);
      toast.success('Member Removed');

      if (selectedEvent) {
        handleManageMembers(selectedEvent); // Refresh modal data

        setEvents(prev => prev.map(ev => {
          if (ev.id === selectedEvent.id) {
            return {
              ...ev,
              membersCount: Math.max(0, ev.membersCount - 1),
            };
          }
          return ev;
        }));
      }
    } catch (error) {
      console.error("Failed to remove member:", error);
      toast.error("Failed to remove member");
    }
  };

  const handleApproveRequest = async (userId: string) => {
    const regId = registrationMap[userId];
    if (!regId) return;
    try {
      await approveRegistration(regId);
      toast.success('Request Approved');

      if (selectedEvent) {
        handleManageMembers(selectedEvent); // Refresh modal data

        // Update dashboard list state
        setEvents(prev => prev.map(ev => {
          if (ev.id === selectedEvent.id) {
            return {
              ...ev,
              requests: ev.requests?.filter(r => r.id !== userId) || [],
              membersCount: ev.membersCount + 1
            };
          }
          return ev;
        }));
      }
    } catch (error) {
      console.error("Failed to approve request:", error);
      toast.error("Failed to approve request");
    }
  };

  const handleRejectRequest = async (userId: string) => {
    const regId = registrationMap[userId];
    if (!regId) return;
    try {
      await rejectRegistration(regId);
      toast.success('Request Rejected');

      if (selectedEvent) {
        handleManageMembers(selectedEvent); // Refresh modal data

        // Update dashboard list state
        setEvents(prev => prev.map(ev => {
          if (ev.id === selectedEvent.id) {
            return {
              ...ev,
              requests: ev.requests?.filter(r => r.id !== userId) || []
            };
          }
          return ev;
        }));
      }
    } catch (error) {
      console.error("Failed to reject request:", error);
      toast.error("Failed to reject request");
    }
  };

  const handleApproveAll = async () => {
    if (!selectedEvent || !selectedEvent.requests) return;
    try {
      await Promise.all(
        selectedEvent.requests.map(user => {
          const regId = registrationMap[user.id];
          if (regId) return approveRegistration(regId);
          return Promise.resolve();
        })
      );
      toast.success('All Requests Approved');

      if (selectedEvent) {
        handleManageMembers(selectedEvent);

        // Update dashboard list state
        setEvents(prev => prev.map(ev => {
          if (ev.id === selectedEvent.id) {
            const addedCount = ev.requests?.length || 0;
            return {
              ...ev,
              requests: [],
              membersCount: ev.membersCount + addedCount
            };
          }
          return ev;
        }));
      }
    } catch (error) {
      console.error("Failed to approve all:", error);
      toast.error("Failed to approve all requests");
    }
  };

  const handleRejectAll = async () => {
    if (!selectedEvent || !selectedEvent.requests) return;
    try {
      await Promise.all(
        selectedEvent.requests.map(user => {
          const regId = registrationMap[user.id];
          if (regId) return rejectRegistration(regId);
          return Promise.resolve();
        })
      );
      toast.success('All Requests Rejected');

      if (selectedEvent) {
        handleManageMembers(selectedEvent);

        // Update dashboard list state
        setEvents(prev => prev.map(ev => {
          if (ev.id === selectedEvent.id) {
            return {
              ...ev,
              requests: []
            };
          }
          return ev;
        }));
      }
    } catch (error) {
      console.error("Failed to reject all:", error);
      toast.error("Failed to reject all requests");
    }
  };

  const handleMarkCompleted = async (event: Event) => {
    try {
      await completeEvent(event.id);
      toast.success('Event Marked as Completed', {
        description: 'All participants have been notified and marked as completed.',
      });
      fetchEvents();
    } catch (error) {
      console.error("Failed to mark completed:", error);
      toast.error("Failed to complete event");
    }
  };

  const handleDeleteEvent = (event: Event) => {
    setEventToDelete(event);
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (eventToDelete) {
      try {
        await deleteEvent(eventToDelete.id);
        toast.success('Event Deleted');
        fetchEvents();
      } catch (error) {
        console.error("Failed to delete event:", error);
        toast.error("Failed to delete event");
      }
      setEventToDelete(null);
    }
    setDeleteDialogOpen(false);
  };

  const handleCardClick = (event: Event) => {
    navigate(`/events/${event.id}`);
  };

  const toggleTag = (tag: string) => {
    setFilters(prev => ({
      ...prev,
      selectedTags: prev.selectedTags.includes(tag)
        ? prev.selectedTags.filter(t => t !== tag)
        : [...prev.selectedTags, tag]
    }));
  };

  const clearTags = () => {
    setFilters(prev => ({ ...prev, selectedTags: [] }));
  };

  const handleReportAction = (event: Event) => {
    setEvents(prev => prev.map(ev => {
      if (ev.id === event.id) {
        return {
          ...ev,
          pendingReportsCount: Math.max(0, (ev.pendingReportsCount || 0) - 1)
        };
      }
      return ev;
    }));
  };

  const reportsEvent = events.find(ev => ev.id === searchParams.get('reports'));

  return (
    <div className="container mx-auto px-4 py-8 max-w-7xl">
      {/* Header Section */}
      <div className="mb-8">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-3xl font-bold">Event Management</h1>
          <Button onClick={handleCreateEvent}>
            <Plus className="h-4 w-4 mr-2" />
            Create Event
          </Button>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row gap-4">
            {/* Search Bar */}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search events..."
                className="pl-9"
                value={filters.searchQuery}
                onChange={(e) => setFilters(prev => ({ ...prev, searchQuery: e.target.value }))}
              />
            </div>

            {/* Tags Filter */}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-full sm:w-[200px] justify-start">
                  <span className="truncate">
                    {filters.selectedTags.length === 0
                      ? 'Filter by Tags'
                      : `${filters.selectedTags.length} tag${filters.selectedTags.length > 1 ? 's' : ''} selected`}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[280px] p-4" align="start">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-semibold text-sm">Filter by Tags</h4>
                    {filters.selectedTags.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={clearTags}
                        className="h-auto p-1 text-xs"
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {allTags.map(tag => (
                      <Badge
                        key={tag}
                        variant={filters.selectedTags.includes(tag) ? 'default' : 'outline'}
                        className="cursor-pointer"
                        onClick={() => toggleTag(tag)}
                      >
                        {tag}
                      </Badge>
                    ))}
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            {/* Sort Dropdown */}
            <Select
              value={filters.sortBy}
              onValueChange={(value: 'date' | 'members') =>
                setFilters(prev => ({ ...prev, sortBy: value }))
              }
            >
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue placeholder="Sort by..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="date">Sort by Date</SelectItem>
                <SelectItem value="members">Sort by Members</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Selected Tags Display */}
          {filters.selectedTags.length > 0 && (
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-sm text-muted-foreground">Active filters:</span>
              {filters.selectedTags.map(tag => (
                <Badge key={tag} variant="secondary" className="gap-1">
                  {tag}
                  <X
                    className="h-3 w-3 cursor-pointer"
                    onClick={() => toggleTag(tag)}
                  />
                </Badge>
              ))}
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <div className="animate-pulse text-muted-foreground">Loading dashboard...</div>
        </div>
      ) : (
        <Tabs defaultValue="active" className="w-full">
          <TabsList className="grid w-full max-w-2xl grid-cols-3 mb-6">
            <TabsTrigger value="active">Active Events ({activeEvents.length})</TabsTrigger>
            <TabsTrigger value="pending">Pending ({pendingEvents.length})</TabsTrigger>
            <TabsTrigger value="completed">Past Events ({completedEvents.length})</TabsTrigger>
          </TabsList>

          {/* Active Events Tab */}
          <TabsContent value="active" className="mt-6">
            {activeEvents.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <p className="text-lg">No active events found.</p>
                <p className="text-sm mt-2">Create a new event to get started.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {activeEvents.map(event => (
                  <ManagerEventCard
                    key={event.id}
                    event={event}
                    onClick={() => handleCardClick(event)}
                    onManageMembers={handleManageMembers}
                    onMarkCompleted={handleMarkCompleted}
                    onEdit={handleEditEvent}
                    onDelete={handleDeleteEvent}
                    onReportAction={handleReportAction}
                  />
                ))}
              </div>
            )}
          </TabsContent>

          {/* Pending Events Tab */}
          <TabsContent value="pending" className="mt-6">
            {pendingEvents.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <p className="text-lg">No pending events.</p>
                <p className="text-sm mt-2">All events are approved.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {pendingEvents.map(event => (
                  <ManagerEventCard
                    key={event.id}
                    event={event}
                    onClick={() => { }} // No navigation for pending events
                    onManageMembers={handleManageMembers}
                    onMarkCompleted={handleMarkCompleted}
                    onEdit={handleEditEvent}
                    onDelete={handleDeleteEvent}
                    onReportAction={handleReportAction}
                  />
                ))}
              </div>
            )}
          </TabsContent>

          {/* Completed Events Tab */}
          <TabsContent value="completed" className="mt-6">
            {completedEvents.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <p className="text-lg">No completed events.</p>
                <p className="text-sm mt-2">Mark active events as completed when they finish.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {completedEvents.map(event => (
                  <ManagerEventCard
                    key={event.id}
                    event={event}
                    onClick={() => handleCardClick(event)}
                    onManageMembers={handleManageMembers}
                    onMarkCompleted={handleMarkCompleted}
                    onEdit={handleEditEvent}
                    onDelete={handleDeleteEvent}
                    onReportAction={handleReportAction}
                  />
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}

      {/* Modals */}
      <CreateEditEventModal
        event={selectedEvent}
        open={createEditModalOpen}
        onOpenChange={setCreateEditModalOpen}
        onSave={handleSaveEvent}
        availableTags={allTags}
      />

      <ManageMembersModal
        event={selectedEvent}
        open={manageMembersModalOpen}
        onOpenChange={setManageMembersModalOpen}
        onRemoveMember={handleRemoveMember}
        onApproveRequest={handleApproveRequest}
        onRejectRequest={handleRejectRequest}
        onApproveAll={handleApproveAll}
        onRejectAll={handleRejectAll}
      />

      {reportsEvent && (
        <EventReportsDialog
          open
          onOpenChange={(open) => { if (!open) setSearchParams({}, { replace: true }); }}
          eventId={reportsEvent.id}
          eventTitle={reportsEvent.title}
          onReportAction={() => handleReportAction(reportsEvent)}
        />
      )}

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete "{eventToDelete?.title}". This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};