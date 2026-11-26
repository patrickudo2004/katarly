import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Loader2, AlertCircle } from 'lucide-react';

export const AcceptInvite: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const navigate = useNavigate();
  const acceptInvite = useMutation(api.invites.acceptInvite);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  
  const token = searchParams.get('token');

  useEffect(() => {
    if (!token) {
      navigate('/login');
      return;
    }

    const handleInvite = async () => {
      if (isLoading) return;

      if (isAuthenticated) {
        try {
          console.log("Authenticated user, accepting invite directly...");
          await acceptInvite({ token });
          localStorage.removeItem('pending_invite_token');
          navigate('/');
        } catch (error: any) {
          console.error("Failed to accept invite:", error);
          setErrorMessage(error?.message || "Invitation could not be accepted. It may be expired or already used.");
        }
      } else {
        console.log("Unauthenticated user, saving token and redirecting to login...");
        localStorage.setItem('pending_invite_token', token);
        navigate('/login');
      }
    };

    handleInvite();
  }, [token, isAuthenticated, isLoading, navigate, acceptInvite]);

  if (errorMessage) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-[var(--bg-primary)] p-4 text-center">
        <div className="max-w-md w-full p-6 bg-[var(--card-bg)] border border-[var(--border-color)] rounded-2xl shadow-lg">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-[var(--text-primary)]">Invitation Error</h2>
          <p className="text-[var(--text-secondary)] mt-2 text-sm">{errorMessage}</p>
          <button
            onClick={() => navigate('/')}
            className="mt-6 w-full py-2.5 px-4 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-xl transition-colors cursor-pointer"
          >
            Go to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col items-center justify-center bg-[var(--bg-primary)] p-4">
      <div className="text-center">
        <Loader2 className="w-12 h-12 text-purple-600 animate-spin mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-[var(--text-primary)]">Processing Invitation</h2>
        <p className="text-[var(--text-secondary)] mt-2">Setting up your access to the church...</p>
      </div>
    </div>
  );
};
