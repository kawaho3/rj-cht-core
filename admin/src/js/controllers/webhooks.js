angular.module('controllers').controller('WebhooksCtrl',
  function(
    $http,
    $scope,
    Session
  ) {
    'ngInject';
    'use strict';

    const url = '/api/v1/webhooks';
    const reset = () => {
      $scope.draft = { fields: [{}] };
    };

    if (!Session.isAdmin()) {
      $scope.error = 'admin.webhooks.forbidden';
      return;
    }

    $scope.reload = () => {
      $scope.loading = true;
      $scope.error = null;
      return $http.get(url, { cache: false })
        .then(({ data }) => {
          $scope.status = data;
        })
        .catch(() => {
          $scope.status = null;
          $scope.error = 'Error retrieving settings';
        })
        .finally(() => {
          $scope.loading = false;
        });
    };

    $scope.create = () => {
      if ($scope.saving || $scope.loading || !$scope.status) {
        return;
      }
      const { name, url: destination, form, fields, enableOutbound } = $scope.draft;
      const mapping = Object.create(null);
      for (const { target, source } of fields) {
        if (!target || !source || mapping[target]) {
          $scope.error = 'admin.webhooks.invalid';
          return;
        }
        mapping[target] = source;
      }
      $scope.saving = true;
      $scope.error = null;
      return $http.post(url, { name, url: destination, form, mapping, enableOutbound }, {
        headers: { 'Content-Type': 'application/json' }
      })
        .then(() => {
          reset();
          return $scope.reload();
        })
        .catch(err => {
          $scope.error = err.status === 409 ? 'admin.webhooks.conflict' : 'admin.webhooks.invalid';
        })
        .finally(() => {
          $scope.saving = false;
        });
    };

    reset();
    $scope.reload();
  });
