# These scenarios target deliberately broken markup. They are tagged
# @known-issue so they're reported but don't fail CI. They show the platform
# catching real defects.
Feature: Inaccessible controls are detected

  Background:
    Given VoiceOver is running
    And I am on the sign-in page

  @known-issue
  Scenario: Clickable div is not exposed as a button
    When I navigate to "Continue"
    Then the announcement should contain "button"

  @known-issue
  Scenario: Search input has no accessible name
    When I navigate to the "Inaccessible examples" heading
    And I move to the next item
    And I move to the next item
    Then the announcement should contain "Search"
    And the announcement should not contain "edit text, Search"
